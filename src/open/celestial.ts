import * as THREE from 'three/webgpu';
import { float, sampler, texture3D, uniform, uv, vec3, vec4, wgslFn } from 'three/tsl';
import type { OpenWorld } from '../sim/openWorld';
import { RING_THICK, type Planet } from '../sim/space';

/** Worlds drawn at once: the ones that look biggest from where you are. */
const SLOTS = 6;
/** Numbers handed to the shader for each world, four at a time. */
const ROWS = 21;

/**
 * Worlds, their air and their rings, at their true size and distance. Nothing here is a mesh: every pixel's ray is met with the
 * sphere, the shell of air round it and the sheet of the rings by arithmetic, so a world is exact from a point of light to a
 * horizon that fills the screen, and there is no far plane to fall off. Everything is measured from the camera; where each
 * world is arrives worked out in double precision, and the differences that matter (how high you are, how far the front is
 * from each world) arrive already subtracted.
 */
const bodyCode = wgslFn(/* wgsl */`
fn shadeBody(d: vec3f, px: f32, tm: f32, sunCol: vec3f, n: texture_3d<f32>, fac: texture_3d<f32>, s: sampler,
  c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, c5: vec4f, c6: vec4f, c7: vec4f, c8: vec4f, c9: vec4f, c10: vec4f,
  c11: vec4f, c12: vec4f, c13: vec4f, c14: vec4f, c15: vec4f, c16: vec4f, c17: vec4f, c18: vec4f, c19: vec4f, c20: vec4f) -> vec4f {
  let R = c0.w;
  if (R <= 0.0) { return vec4f(0.0); }
  let B = array<vec4f, 21>(c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12, c13, c14, c15, c16, c17, c18, c19, c20);
  let C = c0.xyz; let dist = length(C); let b = dot(C, d);
  // Far from the front its light is the white of something very hot a long way off. With the wall itself filling the sky, it is the colour of the wall.
  let L = c2.xyz; let sA = c2.w; let E = mix(sunCol * c9.w, vec3f(1.0, 0.6, 0.32) * 0.9, c20.w);
  let ringOn = c10.z > 0.0;
  let sh = c6.w; let airOn = (c6.x + c6.y + c6.z + c7.x + c7.y + c7.z) > 0.0;
  let Ra = R * (1.0 + 10.0 * sh);
  let perp2 = max(dot(C, C) - b * b, 0.0); let perp = sqrt(perp2);
  let pr = px * max(b, dist * 0.5);
  let bound = select(select(R, Ra, airOn), R * c10.y, ringOn);
  if (perp > bound + pr * 2.0 || (b < 0.0 && dist > bound)) { return vec4f(0.0); }

  // A world too far off to have a shape: a point of light, as bright as the lit part of it facing you.
  if (R < pr * 1.2 && !ringOn) {
    let cover = min(1.0, (R * R) / (pr * pr)) * exp(-perp2 / (pr * pr * 0.55));
    let phase = 0.5 + 0.5 * dot(-C / dist, L);
    return vec4f((c3.xyz + c4.xyz) * 0.5 * E * phase * cover, cover);
  }

  let h2 = R * R - perp2;
  let hit = h2 > 0.0 && b > 0.0;
  let tP = b - sqrt(max(h2, 0.0));
  let edge = clamp((R - perp) / pr + 0.5, 0.0, 1.0);
  let ro = -C;

  var col = vec3f(0.0); var alpha = 0.0;
  // ---- The ground, or the cloud tops ----
  if (hit) {
    let p = ro + d * tP; let nw = p / R;
    let view = max(dot(nw, -d), 0.02);
    let g = gapAt(p, B);
    // What the front has done to it: the air and cloud torn off as it passes, the ground left glowing and slowly cooling behind.
    let behind = max(-g, 0.0) / R;
    let strip = smoothstep(0.0, 0.22, behind);
    let glow = select(0.0, exp(-behind * 0.9), g < 0.0);
    let su = surface(rot(c1, nw), px * tP / R / view, tm, B, n, fac, s);
    let nrm = normalize(nw + rotInv(c1, su.bump));
    let ndl = dot(nrm, L); let round = dot(nw, L);
    // The light is the whole face of the front, not a point: it reaches round past the edge of the day.
    // Air carries the dusk further still.
    let dusk = select(0.0, 0.07, airOn);
    let lit = clamp((ndl + sA * 0.55) / (1.0 + sA * 0.55), 0.0, 1.0) * smoothstep(-0.02 - sA * 0.7 - dusk, 0.06 + dusk * 2.0, round);
    var shade = sphShadow(p + C, L, c18, sA) * sphShadow(p + C, L, c19, sA);
    if (ringOn) { shade *= ringShade(p, L, B, n, s); }
    let cloud = su.cloud * (1.0 - strip);
    // Cloud is brightest where it's deepest; its thin edges are grey and let the ground through.
    var alb = mix(su.alb, mix(vec3f(0.56, 0.59, 0.64), vec3f(0.93, 0.93, 0.92), su.rough * select(1.0, cloud, cloud > 0.0)), cloud);
    alb = mix(alb, vec3f(0.03, 0.025, 0.022), strip * 0.9);
    col = alb * E * lit * shade + alb * vec3f(0.0025, 0.003, 0.004);
    // Sun on water.
    let hv = normalize(L - d);
    col += E * su.spec * (1.0 - cloud) * shade * (pow(max(dot(nrm, hv), 0.0), 220.0) * 2.4 + pow(max(dot(nrm, hv), 0.0), 24.0) * 0.06) * step(0.0, round);
    col += su.emit * (1.0 - strip * 0.5);
    let crack = su.heat;
    // Crust that has just been through it: black and dull red, brightest along its cracks, the cracks themselves near white while it's fresh.
    col += vec3f(1.1, 0.16, 0.02) * glow * glow * (0.1 + 0.5 * su.rough) + mix(vec3f(1.3, 0.26, 0.03), vec3f(2.6, 1.3, 0.42), glow * glow) * crack * glow * 0.8;
    // The line of the front itself, crossing the world.
    col += vec3f(2.0, 1.0, 0.36) * exp(-pow(g / (R * 0.03 + pr * 1.5), 2.0)) * c20.z;
    alpha = edge;
    col *= edge;
  }

  // ---- The air: Rayleigh and Mie, lit through its own thickness ----
  if (airOn && perp < Ra) {
    let ha = sqrt(max(Ra * Ra - perp2, 0.0));
    let t0 = max(b - ha, 0.0); let t1 = select(b + ha, tP, hit);
    if (t1 > t0) {
      let a = air(ro, d, t0, t1, L, sA, B);
      col = col * a.through + a.glow * E;
      alpha = 1.0 - (1.0 - alpha) * min(a.through.x, min(a.through.y, a.through.z));
    }
  }

  // ---- The rings: a sheet of ice and dust with real thickness, marched through ----
  if (ringOn) {
    let ax = rotInv(c1, vec3f(0.0, 1.0, 0.0));
    let ring = rings(ro, d, ax, select(1.0e30, tP, hit), px, E, L, sA, tm, B, n, s);
    // Whatever of the sheet lies in front of the world goes over it; the rest is behind and already hidden.
    col = col * (1.0 - ring.w) + ring.xyz;
    alpha = 1.0 - (1.0 - alpha) * (1.0 - ring.w);
  }
  return vec4f(col, alpha);
}

fn rot(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
fn rotInv(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(-q.xyz, cross(-q.xyz, v) + q.w * v); }
fn tx(n: texture_3d<f32>, s: sampler, p: vec3f) -> vec4f { return textureSampleLevel(n, s, p, 0.0); }

/** How far a point of this world is ahead of the front (behind it, if negative). o is measured from the world's middle. */
fn gapAt(o: vec3f, B: array<vec4f, 21>) -> f32 {
  let Db = B[20].y; let S = -B[2].xyz * Db;
  return B[20].x + dot(o, 2.0 * S + o) / (length(S + o) + Db);
}

/** Light left after something round stands between a point and the front. p and the thing are both measured from the camera. */
fn sphShadow(p: vec3f, L: vec3f, o: vec4f, sA: f32) -> f32 {
  if (o.w <= 0.0) { return 1.0; }
  let v = o.xyz - p; let along = dot(v, L);
  if (along <= 0.0) { return 1.0; }
  let miss = length(v - L * along); let pen = max(along * sA, o.w * 0.004);
  return smoothstep(o.w - pen, o.w + pen, miss);
}

/** How much ring there is at a distance from the middle, in radii. The same sum the sim puts its rocks by. */
fn ringDens(radii: f32, B: array<vec4f, 21>) -> f32 {
  let t = (radii - B[10].x) / (B[10].y - B[10].x);
  if (t <= 0.0 || t >= 1.0) { return 0.0; }
  var dn = min(1.0, t / 0.04) * min(1.0, (1.0 - t) / 0.07) * (0.25 + 0.75 * min(1.0, t / 0.22));
  let ripple = 0.72 + B[16].z * sin(B[16].x * t + B[16].y) + B[17].y * sin(B[16].w * t + B[17].x) + B[17].w * sin(B[17].z * t + B[12].w);
  dn *= gapIn(t, B[13].xy, B[12].x) * gapIn(t, B[13].zw, B[12].y) * gapIn(t, B[14].xy, B[12].z) * gapIn(t, B[14].zw, B[15].z) * gapIn(t, B[15].xy, B[15].w);
  return clamp(dn * ripple, 0.0, 1.0);
}

fn gapIn(t: f32, g: vec2f, deep: f32) -> f32 { if (g.y <= 0.0) { return 1.0; } let e = (t - g.x) / g.y; return 1.0 - deep * exp(-e * e); }

/** The ring's shadow on the world under it. */
fn ringShade(p: vec3f, L: vec3f, B: array<vec4f, 21>, n: texture_3d<f32>, s: sampler) -> f32 {
  let ax = rotInv(B[1], vec3f(0.0, 1.0, 0.0)); let la = dot(L, ax);
  if (abs(la) < 0.002) { return 1.0; }
  let tl = -dot(p, ax) / la;
  if (tl <= 0.0) { return 1.0; }
  let q = p + L * tl; let radii = length(q) / B[0].w;
  let fine = 0.7 + 0.6 * tx(n, s, vec3f(radii * 31.0 + B[9].x, 0.37, B[9].y)).g;
  return exp(-B[10].z * ringDens(radii, B) * fine / max(abs(la), 0.08));
}

fn rings(ro: vec3f, d: vec3f, ax: vec3f, stop: f32, px: f32, E: vec3f, L: vec3f, sA: f32, tm: f32, B: array<vec4f, 21>, n: texture_3d<f32>, s: sampler) -> vec4f {
  let R = B[0].w; let half = f32(${RING_THICK / 2}); let hc = B[10].w; let mu = dot(d, ax);
  var tin = 0.0; var tout = 0.0;
  let safe = select(mu, select(-1.0e-5, 1.0e-5, mu >= 0.0), abs(mu) < 1.0e-5);
  let ta = (-half - hc) / safe; let tb = (half - hc) / safe;
  tin = max(min(ta, tb), 0.0); tout = min(max(ta, tb), stop);
  // Only as far as the sheet reaches: beyond its outer edge there's nothing to march.
  let bq = dot(ro, d); let cq = dot(ro, ro) - pow(R * B[10].y * 1.02, 2.0); let dq = bq * bq - cq;
  if (dq <= 0.0) { return vec4f(0.0); }
  tin = max(tin, -bq - sqrt(dq)); tout = min(tout, -bq + sqrt(dq));
  if (tout <= tin) { return vec4f(0.0); }
  let la = dot(L, ax); let muS = max(abs(la), 0.03);
  let cosT = dot(d, L);
  // Ice scatters back the way the light came, and dust throws it forward: bright with the light behind you, and a glow round it when you look through.
  let g1 = 0.78; let fwd = (1.0 - g1 * g1) / pow(1.0 + g1 * g1 - 2.0 * g1 * cosT, 1.5);
  let phase = 0.42 + 0.3 * pow(max(-cosT, 0.0), 3.0) + 0.16 * fwd;
  let tint = B[11].xyz; let depth = B[10].z;
  let long = (tout - tin) > half * 60.0;
  let near0 = max(tin, 260.0);
  var col = vec3f(0.0); var T = 1.0; var prev = tin;
  let N = 9;
  for (var k = 0; k < N; k++) {
    var t1 = tin + (tout - tin) * f32(k + 1) / f32(N);
    if (long) { t1 = near0 * pow(tout / near0, f32(k + 1) / f32(N)); }
    let dt = t1 - prev; let t = prev + dt * 0.5; prev = t1;
    if (dt <= 0.0) { continue; }
    let o = ro + d * t; let y = dot(o, ax);
    let flat = o - ax * y; let radii = length(flat) / R;
    var dn = ringDens(radii, B);
    if (dn <= 0.0) { continue; }
    // Ringlets inside ringlets, down to what a pixel can show.
    let foot = px * t / R / max(abs(mu), 0.05);
    let f1 = tx(n, s, vec3f(radii * 31.0 + B[9].x, 0.37, B[9].y)).g;
    let f2 = tx(n, s, vec3f(radii * 190.0 + B[9].y, 0.71, B[9].z)).r;
    let f3 = tx(n, s, vec3f(radii * 1400.0 + B[9].z, 0.13, B[9].x)).g;
    dn *= 0.7 + 0.6 * f1;
    dn *= mix(1.0, 0.55 + 0.9 * f2, clamp(0.004 / foot - 0.5, 0.0, 1.0));
    dn *= mix(1.0, 0.5 + 1.0 * f3, clamp(0.0006 / foot - 0.5, 0.0, 1.0));
    // Close to, it isn't a sheet at all: lanes a few kilometres wide following the orbit, thick in places and thin in others.
    // How far out, counted from where the camera is so the number stays small enough to hold a metre.
    if (t < 600000.0) {
      let fc = -B[0].xyz - ax * dot(-B[0].xyz, ax); let df = flat - fc;
      let rr = dot(df, flat + fc) / (length(flat) + length(fc)) + B[11].w;
      let near = smoothstep(600000.0, 40000.0, t); let pxl = px * t / max(abs(mu), 0.08);
      let lane = tx(n, s, vec3f(rr / 6800.0, y / 9000.0 + 0.3, B[9].x)); let fineL = tx(n, s, vec3f(rr / 850.0, y / 2600.0 + 0.6, B[9].y));
      let clump = tx(n, s, o / 41000.0 + B[9].zxy);
      var k = (lane.r - 0.5) * 1.5 * clamp(1700.0 / pxl - 0.5, 0.0, 1.0) + (fineL.g - 0.5) * 1.1 * clamp(210.0 / pxl - 0.5, 0.0, 1.0) + (clump.r - 0.5) * 0.9;
      dn *= mix(1.0, clamp(1.0 + k * 1.5, 0.06, 2.4), near);
    }
    // Thickest in the middle of the sheet.
    let yy = y / half; dn *= max(0.0, 1.0 - yy * yy) * 1.5;
    let sigma = depth * dn / (2.0 * half);
    let toSun = (half - sign(la) * y) / muS;
    let g = gapAt(o, B); let left = smoothstep(-0.05 * R, 0.0, g);
    let a = 1.0 - exp(-sigma * dt * left);
    let sun = exp(-sigma * toSun * 0.9) * sphShadow(o, L, vec4f(0.0, 0.0, 0.0, R), sA) * sphShadow(o + B[0].xyz, L, B[18], sA);
    let fire = vec3f(3.6, 2.1, 0.9) * exp(-pow(g / (R * 0.02), 2.0)) * B[20].z;
    col += T * a * (tint * E * (phase * sun + 0.004) + fire) * smoothstep(0.0, 500.0, t); T *= 1.0 - a * smoothstep(0.0, 500.0, t);
    if (T < 0.01) { break; }
  }
  return vec4f(col, 1.0 - T);
}

struct Air { glow: vec3f, through: vec3f }
/** Chapman's function, near enough: how much more air a slanting ray goes through than one straight up. X is the radius in scale heights. */
fn slant(c: f32, X: f32) -> f32 { return 1.0 / (max(c, 0.0) + sqrt(0.6366 / X)); }
/** Air between a point and the light, in vertical thicknesses. r from the middle, H the scale height. */
fn sunward(r: f32, cosChi: f32, R: f32, H: f32) -> f32 {
  let dens = exp(-(r - R) / H); let X = r / H;
  if (cosChi >= 0.0) { return dens * slant(cosChi, X); }
  let r0 = r * sqrt(max(1.0 - cosChi * cosChi, 0.0));
  if (r0 < R) { return 1.0e4; }
  return 2.0 * exp(-(r0 - R) / H) * sqrt(1.5708 * r0 / H) - dens * slant(-cosChi, X);
}
fn air(ro: vec3f, d: vec3f, t0: f32, t1: f32, L: vec3f, sA: f32, B: array<vec4f, 21>) -> Air {
  let R = B[0].w; let H = B[6].w * R; let Hm = H * B[8].z;
  let tauR = B[6].xyz; let tauM = B[7].xyz;
  let mu = dot(d, L);
  let pR = 0.0597 * (1.0 + mu * mu) * 8.0;
  let gm = 0.76; let pM = 0.0796 * (1.0 - gm * gm) / pow(1.0 + gm * gm - 2.0 * gm * mu, 1.5) * 8.0;
  let N = 12; let dt = (t1 - t0) / f32(N);
  var odR = 0.0; var odM = 0.0; var I = vec3f(0.0);
  for (var i = 0; i < N; i++) {
    let t = t0 + (f32(i) + 0.5) * dt; let pos = ro + d * t; let r = length(pos);
    let dR = exp(-max(r - R, 0.0) / H) * dt / H; let dM = exp(-max(r - R, 0.0) / Hm) * dt / Hm;
    odR += dR * 0.5; odM += dM * 0.5;
    // The light comes off a wide face, so dusk reaches a little further round than a point of light would carry it.
    let cosChi = dot(pos, L) / r + sA * 0.35;
    let sR = sunward(r, cosChi, R, H); let sM = sunward(r, cosChi, R, Hm);
    let g = gapAt(pos, B);
    // Behind the front the air is going: blown thin, and lit from within while it lasts.
    let gone = smoothstep(0.0, -0.3 * R, g); let lip = exp(-pow(g / (R * 0.03), 2.0)) * B[20].z;
    let through = exp(-(tauR * (odR + sR) + tauM * 1.1 * (odM + sM)));
    I += (tauR * dR * pR + tauM * dM * pM) * through * (1.0 - gone) + (tauR + tauM + 0.02) * (dR + dM) * vec3f(1.1, 0.6, 0.22) * lip * exp(-(tauR * odR + tauM * odM));
    odR += dR * 0.5 * (1.0 - gone); odM += dM * 0.5 * (1.0 - gone);
  }
  return Air(I, exp(-(tauR * odR + tauM * 1.1 * odM)));
}

struct Surf { alb: vec3f, emit: vec3f, bump: vec3f, spec: f32, cloud: f32, heat: f32, rough: f32 }
/** How much of a pattern this fine a pixel can still show: 1 when it's several pixels across, 0 when it's smaller than one. */
fn lod(f: f32, foot: f32) -> f32 { return clamp((0.25 / (f * foot) - 1.0) * 0.6, 0.0, 1.0); }
/** What the world is like at a point on it. nl is in its own frame, turning with it; foot is how much of it one pixel covers. */
fn surface(nl: vec3f, foot: f32, tm: f32, B: array<vec4f, 21>, n: texture_3d<f32>, fac: texture_3d<f32>, s: sampler) -> Surf {
  let kind = B[3].w; let at = B[9].xyz;
  let p0 = B[3].xyz; let p1 = B[4].xyz; let p2 = B[5].xyz;
  let sea = B[4].w; let cover = B[5].w; let caps = B[7].w;
  var o = Surf(p0, vec3f(0.0), vec3f(0.0), 0.0, 0.0, 0.0, 0.5);
  let lat = nl.y;
  if (kind > 1.5 && kind < 2.5) {
    // ---- Gas: bands along the turning, sheared and curled into each other, with storms riding between them ----
    let bands = B[8].x; let shear = B[8].y;
    var q = nl * vec3f(1.0, 2.6, 1.0);
    var spot = 0.0;
    for (var i = 0; i < 4; i++) {
      if (f32(i) >= B[8].w) { break; }
      let fi = f32(i);
      let c = normalize(vec3f(sin(at.x * 37.0 + fi * 2.4), (fract(at.y * 13.0 + fi * 0.37) - 0.5) * 1.1, cos(at.z * 29.0 + fi * 1.9)));
      let size = 0.05 + 0.09 * fract(at.z * 7.0 + fi * 0.61);
      let off = nl - c; let k = exp(-dot(off * vec3f(1.0, 2.2, 1.0), off * vec3f(1.0, 2.2, 1.0)) / (size * size));
      // Wind the pattern round the middle of the storm.
      let ang = k * 5.0; let ca = cos(ang); let sn = sin(ang);
      let r3 = off * ca + cross(c, off) * sn + c * dot(c, off) * (1.0 - ca);
      q += (r3 - off) * vec3f(1.0, 2.6, 1.0); spot = max(spot, k);
    }
    let w1 = tx(n, s, q * 1.15 + at).xyz - 0.5;
    let w2 = tx(n, s, q * 2.9 + w1 * 0.36 + at.yzx).xyz - 0.5;
    var y = lat + (w1.y * 0.085 + w2.y * 0.036) * shear;
    var turb = 0.0; var f = 7.8; var a = 0.5;
    let qq = q + w1 * 0.3 + w2 * 0.12;
    for (var i = 0; i < 7; i++) {
      let l = lod(f, foot); if (l <= 0.0) { break; }
      let t3 = tx(n, s, qq * f + at.zxy * (f32(i) + 1.3) + vec3f(tm * 0.0004 * f, 0.0, 0.0));
      turb += (t3.g - 0.5) * a * l; y += (t3.r - 0.5) * 0.03 * shear * a * l;
      f *= 2.7; a *= 0.62;
    }
    let band = tx(n, s, vec3f(0.31 + at.x, y * bands * 0.115 + at.y, 0.17)).g;
    let thin = tx(n, s, vec3f(0.61, y * bands * 0.42 + at.z, 0.47 + at.x)).r;
    var col = mix(mix(p0, p1, smoothstep(0.3, 0.7, band)), p2, smoothstep(0.45, 0.85, thin) * 0.65);
    col = mix(col, p2 * 1.25, spot * 0.7);
    col *= 0.82 + turb * 1.3;
    col = mix(col, p0 * 0.62 + vec3f(0.03, 0.045, 0.07), smoothstep(1.0 - caps - 0.12, 0.99, abs(lat)) * 0.6);
    o.alb = max(col, vec3f(0.0)); o.heat = clamp(0.3 + turb * 1.6, 0.0, 1.0); o.rough = clamp(0.5 + turb * 2.0, 0.0, 1.0);
    return o;
  }
  // ---- Rock: height in nine sizes, faces and cracks in five, each only where a pixel can show it ----
  let w = tx(n, s, nl * 0.55 + at).xyz - 0.5;
  var h = 0.0; var f = 0.9; var a = 0.5; var rough = 0.0;
  for (var i = 0; i < 9; i++) {
    let l = lod(f, foot); if (l <= 0.0) { break; }
    let t3 = tx(n, s, nl * f + w * (0.3 / (1.0 + f32(i))) + at * (f32(i) + 1.7));
    h += (t3.r - 0.5) * a * l; rough += (t3.g - 0.5) * a * l * select(0.0, 1.0, i > 2);
    f *= 2.3; a *= 0.6;
  }
  var bump = vec3f(0.0); var cracks = 0.0; var rim = 0.0; f = 1.25; a = 0.26;
  for (var i = 0; i < 6; i++) {
    let l = lod(f * 0.5, foot); if (l <= 0.0) { break; }
    let c = tx(fac, s, nl * f + w * 0.2 + at.yzx * (f32(i) + 0.6));
    bump += (c.xyz - 0.5) * a * l;
    if (i == 0) { cracks = smoothstep(0.05, 0.0, c.w); } else { rim += smoothstep(0.16, 0.02, c.w) * a * l; }
    f *= 3.7; a *= 0.72;
  }
  o.bump = bump; o.heat = clamp(cracks + rim * 1.5, 0.0, 1.0); o.rough = clamp(0.5 + rough * 2.4 + h, 0.0, 1.0);
  let ice = smoothstep(1.0 - caps - 0.05, 1.0 - caps + 0.05, abs(lat) + h * 0.22) * step(0.001, caps);
  if (kind > 0.5 && kind < 1.5) {
    // ---- A living world: sea, land by height and by rain, snow on the heights, weather over all of it ----
    let level = (sea - 0.5) * 0.55; let land = smoothstep(level - 0.004, level + 0.004, h);
    let wet = tx(n, s, nl * 1.7 + at.zxy).a;
    let up = (h - level);
    var ground = mix(p2, p1, smoothstep(0.3, 0.7, wet + abs(lat) * 0.3 - 0.15));
    ground = mix(ground, ground * 0.55 + vec3f(0.1), smoothstep(0.1, 0.3, up));
    ground *= 0.8 + rough * 1.6 + rim * 0.5;
    ground = mix(ground, vec3f(0.8, 0.82, 0.86), smoothstep(0.26, 0.36, up + abs(lat) * 0.12));
    let water = mix(p0, p0 * 0.35, smoothstep(0.0, 0.2, -up));
    o.alb = mix(mix(water, ground, land), vec3f(0.84, 0.86, 0.9), ice);
    o.spec = (1.0 - land) * (1.0 - ice);
    o.bump = bump * land;
    // Weather: fronts and curls, drifting.
    let cw = tx(n, s, nl * vec3f(0.9, 1.5, 0.9) + at.yzx + vec3f(tm * 0.00015, 0.0, 0.0)).xyz - 0.5;
    var cl = tx(n, s, nl * 2.1 + cw * 0.5 + at).r * 0.6; var cf = 5.6; var ca = 0.34;
    for (var i = 0; i < 6; i++) {
      let l = lod(cf, foot); if (l <= 0.0) { break; }
      cl += (tx(n, s, nl * cf + cw * 0.3 + at * (f32(i) + 2.1) + vec3f(tm * 0.0002, 0.0, 0.0)).g - 0.5) * ca * l * 1.6; cf *= 2.6; ca *= 0.6;
    }
    // Banks with clear sky between, however near or far you look from: the fine curl only ever moves their edges.
    let lo = 0.44 - cover * 0.3; o.cloud = smoothstep(lo, lo + 0.2, cl) * (0.75 + 0.25 * smoothstep(lo + 0.1, lo + 0.4, cl));
    o.rough = mix(o.rough, smoothstep(lo, lo + 0.45, cl), step(0.001, o.cloud));
    return o;
  }
  var col = mix(p0, p1, smoothstep(-0.22, 0.24, h + rough * 0.4));
  col = mix(col, p2, smoothstep(0.5, 0.8, tx(n, s, nl * 1.3 + at.zxy).a) * 0.6);
  col *= (0.78 + rough * 1.5) * (1.0 - cracks * 0.5) + rim * 0.35;
  col = mix(col, vec3f(0.8, 0.83, 0.88), ice * 0.9);
  o.alb = max(col, vec3f(0.0));
  // Lava where the crust is split, on worlds that have any.
  let lava = B[8].w * select(0.0, 1.0, kind > 2.5 || kind < 0.5);
  if (kind > 2.5 || (kind < 0.5 && B[8].w > 0.0)) {
    let seam = max(cracks, smoothstep(0.62, 0.9, rim * 2.4) * 0.6) * smoothstep(-0.1, 0.25, h + 0.1 + lava * 0.2);
    o.emit = mix(vec3f(1.5, 0.3, 0.04), vec3f(2.6, 1.3, 0.4), seam) * seam * lava * 1.4;
    o.alb *= 1.0 - seam * 0.7;
  }
  return o;
}`);

/** Where along its ray a pixel meets solid ground, if it does. */
const hitCode = wgslFn(/* wgsl */`
fn bodyHit(d: vec3f, px: f32, c0: vec4f) -> f32 {
  let b = dot(c0.xyz, d); let h2 = c0.w * c0.w - (dot(c0.xyz, c0.xyz) - b * b);
  if (c0.w <= 0.0 || b <= 0.0 || h2 <= 0.0 || c0.w < px * b * 1.2) { return 1.0e30; }
  return b - sqrt(h2);
}`);

const rayCode = wgslFn(/* wgsl */`
fn rayDir(uv: vec2f, right: vec4f, up: vec4f, fwd: vec4f) -> vec3f {
  let nd = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  return normalize(fwd.xyz + right.xyz * nd.x * right.w + up.xyz * nd.y * up.w);
}`);

export interface Seen { world: Planet; at: THREE.Vector3; radius: number; toStar: THREE.Vector3; gap: number; far: number }

const KIND: Record<Planet['archetype'], number> = { moon: 0, barren: 0, terrestrial: 1, gasGiant: 2, iceGiant: 2, molten: 3 };
const a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), e = new THREE.Euler(), UP = new THREE.Vector3(0, 1, 0);

export class Celestial {
  private readonly quad: THREE.QuadMesh;
  private readonly rows: { value: THREE.Vector4 }[][] = Array.from({ length: SLOTS }, () => Array.from({ length: ROWS }, () => uniform(new THREE.Vector4())));
  private readonly right = uniform(new THREE.Vector4());
  private readonly up = uniform(new THREE.Vector4());
  private readonly fwd = uniform(new THREE.Vector4());
  private readonly px = uniform(0.001);
  private readonly time = uniform(0);
  private readonly near = uniform(0.6);
  readonly sunCol = uniform(new THREE.Vector3(1, 0.9, 0.8));
  /** The worlds being drawn this frame, nearest first, measured from the camera: for whatever else needs to know what's in the sky. */
  readonly seen: Seen[] = [];

  constructor(noise: THREE.Storage3DTexture, facets: THREE.Storage3DTexture) {
    const n3 = texture3D(noise), f3 = texture3D(facets), call = (f: unknown, args: Record<string, unknown>) => (f as (a: Record<string, unknown>) => ReturnType<typeof vec4>)(args);
    const d = call(rayCode, { uv: uv(), right: this.right, up: this.up, fwd: this.fwd }) as unknown as ReturnType<typeof vec3>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let col: any = vec4(0, 0, 0, 0), t: any = float(1e30);
    // Furthest first, each over the last.
    for (let i = 0; i < SLOTS; i++) {
      const c = Object.fromEntries(this.rows[i].map((u, k) => [`c${k}`, u]));
      const body = call(bodyCode, { d, px: this.px, tm: this.time, sunCol: this.sunCol, n: n3, fac: f3, s: sampler(n3 as never), ...c });
      col = vec4(col.xyz.mul(float(1).sub(body.w)).add(body.xyz), float(1).sub(float(1).sub(col.w).mul(float(1).sub(body.w))));
      t = t.min(call(hitCode, { d, px: this.px, c0: this.rows[i][0] }));
    }
    const m = new THREE.NodeMaterial();
    m.fragmentNode = col;
    // Depth as the camera's own projection would have written it, had it been able to reach this far.
    m.depthNode = this.near.div(t.mul(d.dot(this.fwd.xyz))).clamp(0, 1);
    m.depthTest = false; m.depthWrite = true;
    this.quad = new THREE.QuadMesh(m);
  }

  /** Work out which worlds are in the sky and everything the shader needs to know about each, then draw them. */
  render(r: THREE.WebGPURenderer, w: OpenWorld, cam: THREE.PerspectiveCamera, time: number) {
    const m = cam.matrixWorld.elements, tan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)), size = r.getDrawingBufferSize(new THREE.Vector2());
    this.right.value.set(m[0], m[1], m[2], tan * cam.aspect);
    this.up.value.set(m[4], m[5], m[6], tan);
    this.fwd.value.set(-m[8], -m[9], -m[10], 0);
    this.px.value = (2 * tan) / Math.max(1, size.y);
    this.time.value = time; this.near.value = cam.near;
    const eye = a.copy(cam.position).add(w.origin).clone();
    const list: Seen[] = [], look = new THREE.Vector3(-m[8], -m[9], -m[10]), wide = Math.atan(Math.hypot(tan, tan * cam.aspect)) + 0.02;
    for (const p of w.planets) {
      const gap = w.gapAt(p.pos);
      // Long swallowed: there is a wall of fire between it and you.
      if (gap < -p.radius * 4) continue;
      const at = p.pos.clone().sub(eye), far = at.length();
      if (((p.ring ? p.ringOut : 1) * p.radius) / far < this.px.value * 0.2) continue;
      list.push({ world: p, at, radius: p.radius, toStar: w.star.clone().sub(p.pos).normalize(), gap, far });
    }
    list.sort((x, y) => (y.radius * (y.world.ring ? y.world.ringOut : 1)) / y.far - (x.radius * (x.world.ring ? x.world.ringOut : 1)) / x.far);
    list.length = Math.min(list.length, SLOTS);
    list.sort((x, y) => x.far - y.far);
    this.seen.length = 0; this.seen.push(...list);
    for (let i = 0; i < SLOTS; i++) {
      // Slot 0 is drawn first, so the furthest goes there.
      const s = list[list.length - 1 - i], c = this.rows[i].map((u) => u.value);
      // Nothing of it in the picture: its air, its rings and all are off to one side or behind.
      if (!s || Math.acos(THREE.MathUtils.clamp(s.at.dot(look) / s.far, -1, 1)) > wide + Math.asin(Math.min(1, (s.radius * (s.world.ring ? s.world.ringOut : 1.06)) / s.far))) { c[0].set(0, 0, 0, 0); continue; }
      const p = s.world, l = p.look, starFar = p.pos.distanceTo(w.star), sinA = Math.min(0.98, w.radius / Math.max(starFar, w.radius + 1));
      c[0].set(s.at.x, s.at.y, s.at.z, p.radius);
      // From the world's own turning frame out to space, and back.
      q.setFromEuler(e.set(p.tilt[0], p.tilt[1], p.tilt[2])).multiply(q2.setFromAxisAngle(UP, l.spin * time)).invert();
      c[1].set(q.x, q.y, q.z, q.w);
      c[2].set(s.toStar.x, s.toStar.y, s.toStar.z, sinA);
      c[3].set(...l.palette[0], KIND[p.archetype]); c[4].set(...l.palette[1], l.sea); c[5].set(...l.palette[2], l.cloud);
      c[6].set(l.air[0] * l.airDepth * 0.3, l.air[1] * l.airDepth * 0.3, l.air[2] * l.airDepth * 0.3, l.scaleHeight);
      c[7].set(l.haze[0] * l.hazeDepth * 0.12, l.haze[1] * l.hazeDepth * 0.12, l.haze[2] * l.hazeDepth * 0.12, l.caps);
      c[8].set(l.bands, l.shear, KIND[p.archetype] === 2 ? 1 : 0.35, KIND[p.archetype] === 2 ? l.storms : l.lava);
      // Brighter the more of the sky the front fills from there, and brighter still as it arrives.
      const glare = THREE.MathUtils.clamp(0.42 + 1.15 * sinA, 0.42, 1.5);
      c[9].set(l.at[0], l.at[1], l.at[2], glare);
      c[10].set(p.ringIn, p.ringOut, p.ring ? l.ringDepth : 0, -s.at.dot(p.axis));
      // How far out in the ring plane the camera is, wrapped to the pattern of the lanes so the shader gets a small number.
      b.copy(s.at).negate(); b.addScaledVector(p.axis, -b.dot(p.axis));
      c[11].set(...l.ringTint, b.length() % 6800);
      const g = l.ringGaps, wv = l.ringWaves;
      c[12].set(g[0]?.[2] ?? 0, g[1]?.[2] ?? 0, g[2]?.[2] ?? 0, wv[2][1]);
      c[13].set(g[0]?.[0] ?? 0, g[0]?.[1] ?? 0, g[1]?.[0] ?? 0, g[1]?.[1] ?? 0);
      c[14].set(g[2]?.[0] ?? 0, g[2]?.[1] ?? 0, g[3]?.[0] ?? 0, g[3]?.[1] ?? 0);
      c[15].set(g[4]?.[0] ?? 0, g[4]?.[1] ?? 0, g[3]?.[2] ?? 0, g[4]?.[2] ?? 0);
      c[16].set(wv[0][0], wv[0][1], wv[0][2], wv[1][0]);
      c[17].set(wv[1][1], wv[1][2], wv[2][0], wv[2][2]);
      // Whatever might stand between this world and the light: the two that come nearest to the line.
      const shades = list.filter((o) => o !== s).map((o) => { b.copy(o.world.pos).sub(p.pos); const along = b.dot(s.toStar); return { o, along, miss: b.addScaledVector(s.toStar, -along).length() - o.radius - p.radius * (p.ring ? p.ringOut : 1) }; }).filter((o) => o.along > 0 && o.miss < o.along * 0.2).sort((x, y) => x.miss - y.miss);
      for (let k = 0; k < 2; k++) { const o = shades[k]?.o; if (o) c[18 + k].set(o.at.x, o.at.y, o.at.z, o.radius); else c[18 + k].set(0, 0, 0, 0); }
      c[20].set(s.gap, starFar, s.gap < p.radius * 1.2 && s.gap > -p.radius * 1.2 ? 1 : 0, 0.75 * THREE.MathUtils.smoothstep(sinA, 0.45, 0.95));
    }
    this.quad.render(r);
  }
}
