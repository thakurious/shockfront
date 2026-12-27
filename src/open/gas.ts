import * as THREE from 'three/webgpu';
import { Fn, instanceIndex, sampler, texture, texture3D, textureStore, uniform, uv, uvec3, vec4, wgslFn } from 'three/tsl';
import { O, type OpenWorld } from '../sim/openWorld';
import type { Site, SiteKind, StarGenome } from '../sim/space';
import { Fury } from './fury';

const N = 128;

/**
 * Dust hanging in a place: ground-up rock and frozen fuel, thick enough to see light standing in it. Marched near the camera
 * through the sun's own shadow map, so every column and wreck throws a real shaft, whichever way you look.
 */
const HAZE = /* wgsl */`
fn haze(d: vec3f, tmax: f32, ign: f32, cam: vec4f, place: vec4f, other: vec4f, lit: vec4f, thick: vec4f, toShadow: mat4x4f, shade: texture_depth_2d, n: texture_3d<f32>, s: sampler, o3: vec3f, o4: vec3f, toSun: vec3f) -> vec4f {
  var L = vec3f(0.0); var T = 1.0;
  let far = min(tmax, 5200.0); let mu = dot(d, toSun); let g = 0.58;
  let phase = 0.5 + 0.42 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
  let size = vec2f(textureDimensions(shade)); var prev = 0.0;
  for (var i = 0; i < 22; i++) {
    let f = (f32(i) + ign) / 22.0; let t = far * f * sqrt(f); let next = far * pow(f32(i + 1) / 22.0, 1.5);
    let dt = next - prev; prev = next;
    let p = d * t;
    let a = smoothstep(1.0, 0.5, distance(p, place.xyz) / place.w) * thick.x; let b = smoothstep(1.0, 0.5, distance(p, other.xyz) / other.w) * thick.y;
    if (a + b <= 0.0) { continue; }
    let big = textureSampleLevel(n, s, o3 + p / 15000.0, 0.0); let mid = textureSampleLevel(n, s, o4 + p / 2600.0, 0.0);
    let sigma = (a + b) * (0.12 + 2.4 * smoothstep(0.42, 0.74, mid.g * 0.5 + big.g * 0.5)) * smoothstep(0.0, 130.0, t);
    let q = toShadow * vec4f(cam.xyz + p, 1.0);
    var sun = 1.0;
    if (all(q.xyz > vec3f(0.001)) && all(q.xyz < vec3f(0.999))) { let z = textureLoad(shade, vec2i(vec2f(q.x, 1.0 - q.y) * size), 0); sun = step(z, q.z + 0.0006); }
    else { sun = 0.6; }
    let w = 1.0 - exp(-sigma * dt);
    L += T * w * (lit.xyz * (sun * phase + 0.035) + vec3f(0.013, 0.0155, 0.019) * thick.z); T *= 1.0 - w;
  }
  return vec4f(L, T);
}
`;

/** Tiling noise, worked out once on the GPU. r: billows, g: detail, b: filaments, a: cells. */
const noiseCode = wgslFn(/* wgsl */`
fn cloudNoise(c: vec3f) -> vec4f {
  let p = c / ${N}.0;
  let warp = vec3f(gfbm(p, 4.0, 3), gfbm(p + 0.37, 4.0, 3), gfbm(p + 0.71, 4.0, 3));
  let billow = gfbm(p, 4.0, 5) * 0.5 + 0.5;
  let cells = 1.0 - (cell(p, 4.0) * 0.6 + cell(p, 9.0) * 0.28 + cell(p, 18.0) * 0.12);
  let r = clamp((billow - (1.0 - cells) * 0.42) / 0.62, 0.0, 1.0);
  let g = clamp(gfbm(p + warp * 0.03, 8.0, 4) * 0.62 + 0.5, 0.0, 1.0);
  let w = p + warp * 0.09;
  let f = 1.0 - abs(gfbm(w, 5.0, 4)) * 1.9;
  let b = clamp(f, 0.0, 1.0);
  return vec4f(r, g, b, clamp(cells, 0.0, 1.0));
}
fn h3(p: vec3f, per: f32) -> vec3f {
  let q = vec3<u32>(vec3<i32>(((p % per) + per) % per));
  var v = q * vec3<u32>(1664525u, 22695477u, 214013u) + vec3<u32>(1013904223u, 1u, 2531011u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v = v ^ (v >> vec3<u32>(16u));
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v = v ^ (v >> vec3<u32>(16u));
  return vec3f(v & vec3<u32>(65535u)) / 65535.0;
}
fn grad(p: vec3f, per: f32) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var s = 0.0;
  for (var k = 0; k < 8; k++) {
    let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32((k >> 2) & 1));
    let g = normalize(h3(i + o, per) * 2.0 - 1.0 + 1e-4);
    let w = mix(1.0 - u, u, o);
    s += dot(g, f - o) * w.x * w.y * w.z;
  }
  return s * 1.5;
}
fn gfbm(p: vec3f, f0: f32, n: i32) -> f32 {
  var s = 0.0; var a = 0.55; var f = f0;
  for (var i = 0; i < n; i++) { s += a * grad(p * f, f); a *= 0.52; f *= 2.0; }
  return s;
}
fn cell(p: vec3f, f: f32) -> f32 {
  let q = p * f; let i = floor(q); var d = 1.0;
  for (var x = -1; x <= 1; x++) { for (var y = -1; y <= 1; y++) { for (var z = -1; z <= 1; z++) {
    let o = vec3f(f32(x), f32(y), f32(z));
    let e = o + h3(i + o, f) - (q - i);
    d = min(d, dot(e, e));
  } } }
  return sqrt(d);
}`);

/**
 * One ray per low-resolution pixel, out to 3,000 km. Space is empty: near you there's nothing at all, and what gas there is
 * hangs in separate banks with an edge, a lit side and a dark side. Behind everything is the sky itself.
 * Everything is measured from the camera; where that is in the noise arrives as offsets.
 */
const marchCode = wgslFn(/* wgsl */`
fn marchGas(uv: vec2f, depthTex: texture_depth_2d, n: texture_3d<f32>, fac: texture_3d<f32>, s: sampler,
  right: vec4f, up: vec4f, fwd: vec4f, away: vec4f, o1: vec4f, o2: vec4f, o3: vec4f, o4: vec4f,
  r0: vec4f, r1: vec4f, r2: vec4f, r3: vec4f, scales: vec4f, weights: vec4f,
  p0: vec4f, p1: vec4f, p2: vec4f, h0: vec4f, h1: vec4f, h2: vec4f, b0: vec4f, b1: vec4f, b2: vec4f, wide: vec4f,
  lamp: vec4f, wave: vec4f, misc: vec4f, starRim: vec4f, starCore: vec4f, landA: mat4x4f, landB: mat4x4f, lookA: mat4x4f, lookB: mat4x4f, air: vec4f,
  eye: vec4f, place: vec4f, other: vec4f, lit: vec4f, thickness: vec4f, toShadow: mat4x4f, shade: texture_depth_2d) -> vec4f {
  let dim = vec2f(textureDimensions(depthTex));
  let z = textureLoad(depthTex, vec2i(min(uv * dim, dim - 1.0)), 0);
  let nd = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let v = fwd.xyz + right.xyz * nd.x * right.w + up.xyz * nd.y * up.w;
  let len = length(v); let d = v / len;
  let near = fwd.w; let far = 4.0e6;
  let hit = near * far / (z * (far - near) + near) * len;
  // Extend raymarch depth cap to 2.5e6 (2,500 km) so distant planets up to 1,900 km are NEVER sliced in half!
  let tmax = min(hit, 2.5e6);
  let sky = z < 2.0e-7;

  let D = away.w; let gap = o1.w; let R = D - gap;
  let c = -away.xyz * D;
  let heat = o4.w; let frame = o3.w; let arms = lamp.w;
  let thick = clamp(gap * 0.3, 260.0, 42000.0);
  let px = uv * misc.xy;
  let ign = fract(52.9829189 * fract(dot(floor(px) + frame * 5.588238, vec2f(0.06711056, 0.00583715))));

  // ---- The front: a ragged, hydrodynamically unstable supernova shockfront round the dying star ----
  // Rayleigh-Taylor plasma lobes, erupting plumes, and curling arms make the silhouette genuinely jagged & organic (never a smooth ball!).
  var tf = 0.0;
  for (var k = 0; k < 72; k++) {
    let e = d * tf - c; let r = length(e); let dirE = e / max(r, 1.0);
    let side = length(d * tf - away.xyz * dot(d * tf, away.xyz));
    // Multi-scale Rayleigh-Taylor surface roughness deforms the outer shockfront silhouette asymmetrically!
    let rt1 = textureSampleLevel(n, s, r0.xyz + dirE * 1.15, 0.0).r - 0.48;
    let rt2 = textureSampleLevel(n, s, r1.xyz + dirE * 3.1, 0.0).b - 0.48;
    let rtLobe = (rt1 * 0.72 + rt2 * 0.34) * thick * 0.95;
    let f = r - R - 0.85 * (thick + arms * side + burst(dirE, R, p0, p1, p2, h0, h1, h2).x) - rtLobe;
    if (f < 30.0 + tf * 0.004) { break; }
    tf += f * 0.56;
    if (tf > 2.5e6 || k == 71) { tf = 1.0e9; break; }
  }
  let tstart = tf;

  var L = vec3f(0.0); var T = 1.0;
  var F = vec3f(0.0); var FT = 1.0; var at = 0.0; var seen = 0.0; var tfront = 1.0e9;
  if (tf < 1.0e8 && tmax > tstart) {
    let facing = max(0.0, dot(d, -away.xyz));
    let core = pow(facing, 14.0);
    let q0 = d * tstart; let within = 1.0 - smoothstep(-160.0, 200.0, gap);
    let n0 = normalize(q0 - c);
    let base = thick + 2400.0 * within + arms * length(q0 - away.xyz * dot(q0, away.xyz));
    let th = base + burst(n0, R, p0, p1, p2, h0, h1, h2).x * 0.7;
    let ndv = abs(dot(d, n0));
    let graze = clamp(ndv, 0.22, 1.0);
    let ds = th * 2.35 / 26.0 / graze; var last = 0.0;
    // Subtle wispy ionized grazing mist along ragged outer cloud crests (zero opaque chalk-white cutout border!).
    let shellTex = textureSampleLevel(n, s, r1.xyz + n0 * 5.2, 0.0);
    let rimGraze = clamp(1.0 - ndv, 0.0, 1.0);
    let shockSheath = (pow(rimGraze, 4.6) * pow(shellTex.b, 1.4) * starRim.xyz * 0.34
                    + pow(rimGraze, 12.0) * shellTex.g * mix(starRim.xyz, vec3f(1.8, 1.5, 1.15), 0.5) * 0.28)
                    * (1.0 - within) * smoothstep(2.4e6, 2.2e5, tstart);
    // The pattern is pinned to the point of the front nearest you and grows out of it.
    let pin = away.xyz * gap;
    let ashBias = starRim.w;
    for (var k = 0; k < 26; k++) {
      let t = tstart + (f32(k) + ign) * ds;
      if (t > tmax || FT < 0.012) { break; }
      let p = d * t; let e = p - c; let rs = length(e); let dirE = e / max(rs, 1.0);
      let b = burst(dirE, R, p0, p1, p2, h0, h1, h2);
      let rt1 = textureSampleLevel(n, s, r0.xyz + dirE * 1.15, 0.0).r - 0.48;
      let x = min((R + (base + b.x) * 0.85 + rt1 * thick * 0.72 - rs) / (th * 1.7), 0.8 + smoothstep(-200.0, 600.0, gap)); last = x;
      let q = p + pin;
      let fit = log(scales / (t * 0.75 + 300.0)); let w = weights * exp(-fit * fit * 0.3) + 1.0e-5; let ws = w / (w.x + w.y + w.z + w.w);
      var a1 = vec4f(0.46, 0.5, 0.0, 0.45); if (ws.x > 0.05) { a1 = textureSampleLevel(n, s, r0.xyz + q / scales.x, 0.0); }
      var a2 = vec4f(0.46, 0.5, 0.0, 0.45); if (ws.y > 0.05) { a2 = textureSampleLevel(n, s, r1.xyz + q / scales.y, 0.0); }
      var a3 = vec4f(0.46, 0.5, 0.0, 0.45); if (ws.z > 0.05) { a3 = textureSampleLevel(n, s, r2.xyz + q / scales.z, 0.0); }
      var a4 = vec4f(0.46, 0.5, 0.0, 0.45); if (ws.w > 0.05) { a4 = textureSampleLevel(n, s, r3.xyz + q / scales.w, 0.0); }
      var body = (dot(vec4f(a1.r, a2.r, a3.r, a4.r), ws) - 0.46) * 1.85 + 0.5;
      let ridge = vec4f(a1.b, a2.b, a3.b, a4.b) * (0.4 + 0.6 * min(vec4f(1.0), ws * 2.6));
      var fil = max(max(ridge.x, ridge.y), max(ridge.z, ridge.w));
      let pits = dot(vec4f(a1.a, a2.a, a3.a, a4.a), ws);
      if (t < 7500.0) { let a5 = textureSampleLevel(n, s, o4.xyz + p / 283.333, 0.0); let k5 = smoothstep(7500.0, 700.0, t); body += (a5.g - 0.5) * 0.42 * k5; fil = mix(fil, fil * 0.55 + a5.b * 0.45, k5); }
      let rho = smoothstep(0.0, 0.28, x + body - 0.68);
      if (rho > 0.0) {
        // ---- Beer-Lambert Volcanic Self-Shadowing: 1 fast back-shadow tap deeper toward the dying star! ----
        let backQ = q - dirE * (th * 0.42);
        let backOcc = textureSampleLevel(n, s, r1.xyz + backQ / scales.y, 0.0).r * 0.62
                    + textureSampleLevel(n, s, r0.xyz + backQ / scales.x, 0.0).a * 0.38;
        let backClear = exp(-smoothstep(0.30, 0.72, backOcc) * 3.1);

        let hot = clamp(x * 0.88 + (body - 0.5) * 0.96 + core * 0.38 * (1.0 - within) + b.y * 0.35, 0.0, 1.4);
        // Sculptural Worley-eroded dark volcanic obsidian ash cathedrals (thick fronts pitch-dark, thin backlit crests glowing copper!).
        let dark = smoothstep(0.36, 0.66, (pits + (body - 0.5) * 0.36) * ashBias) * (1.0 - smoothstep(0.46, 1.05, x + b.y));
        let crest = smoothstep(0.10, 0.42, dark) * smoothstep(0.88, 0.36, dark);
        let silverLining = backClear * crest;

        // Hairline 3D Voronoi dielectric lightning cracks (facets.w = exact F2 - F1!) buried inside dark ash cavities!
        let f1 = textureSampleLevel(fac, s, r1.xyz + q / (scales.y * 0.55), 0.0).w;
        let f2 = textureSampleLevel(fac, s, r2.xyz + q / (scales.z * 0.85), 0.0).w;
        let crackGate = smoothstep(0.46, 0.80, fil) * smoothstep(0.06, 0.42, x);
        let voroCrack = (smoothstep(0.065, 0.010, f1) + smoothstep(0.055, 0.008, f2) * 0.65) * crackGate;

        let vein = pow(clamp(fil * 1.04, 0.0, 1.0), 15.0);
        let furnaceCol = mix(starCore.xyz * 0.16, mix(starCore.xyz, vec3f(3.2, 2.55, 1.75), smoothstep(0.48, 1.12, hot)), smoothstep(0.14, 0.68, hot));
        var em = furnaceCol * (hot * hot * 0.15 + vein * 4.4 * (0.10 + hot)) * (1.0 - dark * 0.985) * (0.36 + 0.50 * core * (1.0 - within) + b.y * 0.70);
        // Deep pitch-dark obsidian ash body + burnt-copper backlit volcanic rim glow + cool outer grazing mist!
        em += vec3f(0.006, 0.005, 0.005) * dark;
        em += mix(starCore.xyz * 0.55, vec3f(2.4, 1.25, 0.48), silverLining) * silverLining * 0.92;
        em += starRim.xyz * exp(-max(x, 0.0) * 5.2) * crest * 0.38;
        // Crisp razor-thin hairline cosmic lightning fractures + storm strike surges!
        let bolt = strike(p, b0, wide.x) + strike(p, b1, wide.y) + strike(p, b2, wide.z);
        em += vec3f(3.8, 2.6, 1.35) * voroCrack * (0.48 + bolt * 3.2);
        em += vec3f(1.35, 1.15, 0.95) * bolt * (0.10 + vein * 8.5 + (1.0 - dark) * hot * 0.30);

        let a = 1.0 - exp(-rho * (4.0 - 1.4 * within + dark * 6.8) * ds / th * 1.55);
        F += FT * a * em; at += FT * a * t; seen += FT * a; FT *= 1.0 - a;
      }
    }
    if (tmax > tstart + th * 2.35 / graze) {
      F += FT * mix(starCore.xyz * 0.25, vec3f(2.4, 1.9, 1.3), core) * smoothstep(0.48, 1.0, last); at += FT * (tstart + th); seen += FT; FT *= 1.0 - smoothstep(0.48, 1.0, last);
    }
    // Delicate wispy ionizing fringe strictly on thin tattered outer ash wisps (never a bright white paper rim!).
    F += shockSheath * smoothstep(0.05, 0.35, seen) * (1.0 - smoothstep(0.45, 0.92, seen) * 0.65);
    tfront = at / max(seen, 1.0e-4);
  }
  var placed = seen < 0.004;

  // ---- Delicate Wispy Solar Magnetic Prominence Arches (NASA SDO fibrous filaments, NEVER a thick neon hoop!) ----
  var prom = vec3f(0.0);
  if (gap > 8000.0 && tmax > 12000.0) {
    let tAnim = o2.w;
    let refUp = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(away.y) > 0.9);
    let sideU = normalize(cross(refUp, away.xyz));
    let sideV = cross(away.xyz, sideU);
    let Rvis = R + thick * 0.65;
    let cosLimb = clamp(Rvis / max(D, Rvis + 1.0), 0.14, 0.965);
    let sinLimb = sqrt(max(0.005, 1.0 - cosLimb * cosLimb));
    for (var m = 0; m < 5; m++) {
      let fm = f32(m);
      let phase = fract(tAnim * (0.011 + fm * 0.0027) + fm * 0.21);
      let life = sin(phase * 3.14159265);
      if (life < 0.10) { continue; }
      let ang = fm * 1.256 + 0.22 + sin(tAnim * 0.009 + fm * 2.1) * 0.06;
      let limbDir = normalize(sideU * cos(ang) + sideV * sin(ang));
      let footDir = normalize(away.xyz * cosLimb + limbDir * sinLimb);
      let spanDir = normalize(cross(away.xyz, limbDir));
      let planeN = normalize(cross(footDir, spanDir));
      let archCenter = c + footDir * (Rvis * 1.03);
      let denom = dot(d, planeN);
      if (abs(denom) < 0.03) { continue; }
      let tp = dot(archCenter, planeN) / denom;
      if (tp <= 4000.0 || tp >= tmax) { continue; }
      let hp = d * tp - archCenter;
      let lx = dot(hp, spanDir);
      let ly = dot(hp, footDir);
      if (ly < -Rvis * 0.02) { continue; }
      // Asymmetric solar magnetic dipole arch (9%–14% of Rvis), stretched & turbulently frayed into braided plasma strands!
      let baseR = Rvis * (0.095 + 0.042 * sin(fm * 2.9 + 0.8)) * (0.76 + 0.32 * phase);
      let phi = atan2(ly, lx);
      let warpN = textureSampleLevel(n, s, vec3f(phi * 1.6 - tAnim * 0.04 + fm * 0.37, fm * 0.61, 0.23), 0.0);
      let archRx = baseR * (1.18 + 0.24 * (warpN.r - 0.5));
      let archRy = baseR * (0.76 + 0.36 * (warpN.g - 0.5) + 0.14 * sin(phi * 2.0 + fm));
      let rEll = length(vec2f(lx / max(archRx, 1.0), ly / max(archRy, 1.0)));
      // Thin feathery plasma flux-rope ribbons tapering gracefully toward the top of the loop!
      let apexThin = 0.45 + 0.55 * (1.0 - clamp(sin(phi), 0.0, 1.0));
      let tubeW = (0.048 + 0.022 * (1.0 - life)) * apexThin;
      let dTube = abs(rEll - 1.0);
      if (dTube > tubeW * 4.5) { continue; }
      let footFade = smoothstep(-0.04, 0.28, sin(phi));
      let strand1 = textureSampleLevel(n, s, vec3f(phi * 3.4 - tAnim * 0.06 + fm * 0.31, rEll * 6.5, fm * 0.43), 0.0).b;
      let strand2 = textureSampleLevel(n, s, vec3f(phi * 7.8 + tAnim * 0.09, dTube / max(tubeW, 0.001) * 2.4, fm * 0.71), 0.0).g;
      // Split into fine braided filaments with genuine dark gaps between strands!
      let braid = smoothstep(0.32, 0.82, strand1 * 0.62 + strand2 * 0.52);
      let coreStrand = exp(-pow(dTube / (tubeW * 0.45), 2.0)) * braid;
      let softVeil = exp(-pow(dTube / (tubeW * 1.9), 2.0)) * (0.22 + 0.55 * strand1);
      let loopCol = mix(starCore.xyz * 0.85, vec3f(2.6, 1.45, 0.62), coreStrand);
      let intensity = (coreStrand * 0.72 + softVeil * 0.22) * footFade * life * (0.65 + 0.35 * misc.w);
      let behindFront = select(1.0, FT, tp > tfront);
      prom += loopCol * intensity * behindFront;
    }
  }

  // ---- Shock waves: thin shells, brightest where you look along them ----
  var ts = vec3f(1.0e9); var sheet = array<vec3f, 3>(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let bq = dot(d, c);
  for (var w = 0; w < 3; w++) {
    let r = wave[w]; if (r <= 0.0) { continue; }
    let S = R + r; let disc = bq * bq - (D * D - S * S); if (disc <= 0.0) { continue; }
    let q = sqrt(disc); let t = select(bq - q, bq + q, S > D); if (t <= 0.0 || t > min(tmax, 9.0e5)) { continue; }
    let p = d * t; let edge = clamp(1.0 / (0.05 + abs(dot(d, normalize(p - c)))), 1.0, 9.0);
    let tex = textureSampleLevel(n, s, r1.xyz + p / 61000.0, 0.0); let fine = textureSampleLevel(n, s, r2.xyz + p / 13000.0, 0.0);
    let close = smoothstep(24000.0, 5000.0, t); let tiny = textureSampleLevel(n, s, r3.xyz + p / 2900.0, 0.0);
    let thread = pow(clamp(mix(tex.b * 0.55 + fine.b * 0.47, fine.b * 0.42 + tiny.b * 0.6, close), 0.0, 1.0), 8.0);
    let calm = mix(thread, 0.14, smoothstep(3.5, 7.5, edge));
    // Whisper-thin, clean pale-gold shock arc — never smears noise across the screen.
    ts[w] = t; sheet[w] = mix(vec3f(0.75, 0.78, 0.84), vec3f(1.4, 0.95, 0.58), calm) * (0.004 + 0.08 * calm) * edge * (0.05 + 0.95 * smoothstep(1.8, 5.5, edge)) * misc.w * smoothstep(0.0, 1400.0, t) * smoothstep(400.0, 12000.0, r);
  }

  // ---- Banks of gas ----
  let sunCol = mix(vec3f(1.0, 0.86, 0.72), vec3f(1.25, 0.56, 0.27), smoothstep(0.1, 0.85, heat)) * misc.z;
  let steps = 40.0; let t0 = 3000.0; let ratio = log(1.0e6 / t0) / steps;
  let mu = dot(d, -away.xyz);
  let phase = 0.62 + 0.25 * mu * mu + 2.2 * pow(max(mu, 0.0), 7.0);
  var i = ign; var prev = 0.0;
  for (var k = 0; k < 42; k++) {
    let t = t0 * exp(ratio * i);
    let t1 = min(t0 * exp(ratio * (i + 0.5)), tmax);
    let dt = t1 - prev;
    if (dt <= 0.0 || T < 0.015) { break; }
    if (!placed && t > tfront) { L += T * F; T *= FT; placed = true; }
    for (var w = 0; w < 3; w++) { if (ts[w] >= prev && ts[w] < t1) { L += T * sheet[w]; } }
    let tm = min(t, tmax); let p = d * tm;
    prev = t1; i += 1.0;
    let big = textureSampleLevel(n, s, o1.xyz + p / 1500000.0, 0.0);
    // The veil: thin gas between here and the far sky. It begins well away from you, so nothing close is washed out.
    let thinGas = smoothstep(0.3, 0.72, big.g * 0.6 + big.r * 0.4) * smoothstep(45000.0, 260000.0, tm) * air.w;
    if (thinGas > 0.004) {
      let va = 1.0 - exp(-thinGas * dt / 1300000.0);
      L += T * va * veilTint(d, big.b, mu, sunCol) * air.xyz * (0.5 + 1.1 * big.b); T *= 1.0 - va;
    }
    // Most of space has nothing thicker in it.
    // What this stretch of space is like: how much gas, and what colour. The nearest regions run into each other.
    var land = vec4f(0.0); var sum = 0.0;
    for (var g = 0; g < 8; g++) {
      let o = select(landB[g & 3], landA[g & 3], g < 4); let kd = distance(p + (big.xyz - 0.5) * 90000.0, o.xyz);
      let kw = exp((o.w - kd) / 16000.0); land += kw * select(lookB[g & 3], lookA[g & 3], g < 4); sum += kw;
    }
    land /= max(sum, 1.0e-20);
    // Where gas is thick it stands in separate towers and heaps, tens of kilometres across.
    var lump = 0.2; var bank = 0.0;
    if (land.w > 0.13) { bank = (textureSampleLevel(n, s, o1.yzx + p.yzx / 500000.0, 0.0).r - 0.5) * smoothstep(0.13, 0.22, land.w) * 1.3; lump = 0.3; } let floorAt = 0.79 - land.w;
    let cover = big.r + bank - floorAt - 0.12 * exp(-tm / 40000.0);
    let rel = p - c; let rs = length(rel); let ahead = rs - R;
    var singe = exp(-max(ahead, 0.0) / (2600.0 + thick * 0.8)) * misc.w;
    if (cover <= -0.2 - lump * 0.12 && singe < 0.01) { continue; }
    let mid = textureSampleLevel(n, s, o2.xyz + p / 96000.0, 0.0);
    var shape = cover * 1.9 + (mid.r - 0.5) * lump + (mid.g - 0.5) * 0.07;
    var fray = mid.b;
    if (tm < 260000.0) { let q = textureSampleLevel(n, s, o3.xyz + p / 15000.0, 0.0); let k3 = smoothstep(260000.0, 70000.0, tm); shape += ((q.g - 0.5) * 0.09 + (q.r - 0.5) * 0.04) * k3; fray = mix(fray, q.b, 0.5 * k3); }
    let dens = smoothstep(-0.12, 0.85, shape);
    // Scorched gas just ahead of the front: torn wisps, never an even sheet.
    singe *= 0.04 + 1.6 * smoothstep(0.45, 0.95, fray) * smoothstep(0.3, 0.7, mid.g);
    let sigma = dens * dens * (0.3 + 0.7 * dens) / 14000.0 + singe / 95000.0;
    if (sigma < 1.0e-8) { continue; }
    // Lit from the side as well as from behind you: a bank seen with the light square on it is flat.
    let out = rel / rs; let sun = normalize(-out + lamp.xyz);
    let ls = 5000.0 + tm * 0.05;
    let lp = p + sun * ls; let lp2 = p + sun * ls * 2.7;
    let g1 = textureSampleLevel(n, s, o2.xyz + lp / 96000.0, 0.0); let g2 = textureSampleLevel(n, s, o2.xyz + lp2 / 96000.0, 0.0);
    let sh1 = (textureSampleLevel(n, s, o1.xyz + lp / 1500000.0, 0.0).r + bank - floorAt) * 1.9 + (g1.r - 0.5) * lump + (g1.g - 0.5) * 0.07;
    let sh2 = (textureSampleLevel(n, s, o1.xyz + lp2 / 1500000.0, 0.0).r + bank - floorAt) * 1.9 + (g2.r - 0.5) * lump;
    let lit = exp(-(smoothstep(0.0, 0.26, sh1) * 2.9 + smoothstep(0.0, 0.26, sh2) * 2.7));
    let kind = textureSampleLevel(n, s, o1.zxy + p.zxy / 1500000.0, 0.0).r;
    let albedo = mix(mix(vec3f(0.42, 0.52, 0.66), vec3f(0.74, 0.67, 0.6), smoothstep(0.44, 0.66, kind)), vec3f(0.12, 0.07, 0.05), smoothstep(0.5, 0.8, fray) * 0.5 * (1.0 - smoothstep(0.1, 0.22, land.w))) * land.xyz;
    let reach = exp(-max(ahead, 0.0) / 700000.0) * 0.75 + 0.25;
    var glow = albedo * (sunCol * lit * phase * reach * 1.75 + vec3f(0.004, 0.007, 0.012) + sunCol * (0.012 + 0.03 * smoothstep(0.13, 0.22, land.w)));
    // Thin edges shine faintly by themselves: oxygen blue-green, hydrogen red, as in any photograph of a nebula.
    let rim = dens * (1.0 - dens) * 4.0 * (0.25 + 1.5 * fray * fray * fray);
    glow += mix(vec3f(0.004, 0.017, 0.022), vec3f(0.02, 0.0065, 0.006), smoothstep(0.38, 0.58, kind)) * rim * lamp2(big.b) * (1.0 - smoothstep(0.1, 0.22, land.w));
    glow += vec3f(0.42, 0.13, 0.036) * singe * (0.12 + mid.b * mid.b * 1.2);
    for (var w = 0; w < 3; w++) {
      let r = wave[w];
      if (r > 0.0) { let e = (ahead - r) / (900.0 + tm * 0.05); glow += vec3f(0.9, 0.62, 0.42) * exp(select(-e * e * 6.0, -abs(e) * 0.8, e < 0.0)) * (0.3 + 1.4 * mid.b * mid.b) * misc.w; }
    }
    let a = 1.0 - exp(-sigma * dt);
    L += T * a * glow; T *= 1.0 - a;
  }
  if (!placed) { L += T * F; T *= FT; }
  L += prom * (0.35 + 0.65 * T);
  if (sky && T > 0.01) { L += T * deep(d, mu, sunCol, n, s) * air.xyz; }
  if (thickness.x + thickness.y > 0.0) { let h = haze(d, tmax, ign, eye, place, other, lit, thickness, toShadow, shade, n, s, o3.xyz, o4.xyz, -away.xyz); L = h.xyz + h.w * L; T *= h.w; }
  return vec4f(L, T);
}
${HAZE}
fn lamp2(x: f32) -> f32 { return 0.4 + 1.6 * x * x; }
/** How far plumes lift the front's surface in a direction from the star, and how hot they still are there. */
fn burst(e: vec3f, R: f32, p0: vec4f, p1: vec4f, p2: vec4f, h0: vec4f, h1: vec4f, h2: vec4f) -> vec2f {
  return one(e, R, p0, h0) + one(e, R, p1, h1) + one(e, R, p2, h2);
}
fn one(e: vec3f, R: f32, p: vec4f, h: vec4f) -> vec2f {
  if (h.x <= 0.0) { return vec2f(0.0); }
  let o = (e - p.xyz) * R / p.w; let k = exp(-dot(o, o) * 2.4);
  return vec2f(h.x * k, h.y * k);
}
fn strike(p: vec3f, b: vec4f, w: f32) -> f32 {
  if (b.w <= 0.0) { return 0.0; }
  let o = (p - b.xyz) / w; return b.w * exp(-dot(o, o));
}
/** Quiet, restrained atmospheric mist (like 01-slate.jpg): cool charcoal-slate with gentle warm starlight fade. */
fn veilTint(d: vec3f, k: f32, mu: f32, sun: vec3f) -> vec3f {
  let cool = mix(vec3f(0.009, 0.0115, 0.0145), vec3f(0.013, 0.013, 0.0145), smoothstep(0.35, 0.8, k));
  let warm = sun * vec3f(0.018, 0.0135, 0.010) * pow(smoothstep(-0.3, 1.0, mu), 1.8);
  return cool + warm;
}
/** Calm, atmospheric deep space: broad smooth slate-charcoal veils, quiet negative space so silhouettes and worlds command the frame. */
fn deep(d: vec3f, mu: f32, sun: vec3f, n: texture_3d<f32>, s: sampler) -> vec3f {
  let pole = vec3f(0.36, 0.86, -0.36); let b = dot(d, pole);
  let low = textureSampleLevel(n, s, d * 0.09 + 0.07, 0.0);
  let q = d + pole * b * 0.42 + (low.xyz - 0.5) * 0.34;
  let a = textureSampleLevel(n, s, q * 0.16 + 0.17, 0.0); let f = textureSampleLevel(n, s, q * 0.46 + 0.61, 0.0); let g = textureSampleLevel(n, s, q * 1.4 + 0.29, 0.0);
  let soft = a.g * 0.58 + f.g * 0.30 + g.g * 0.12;
  let lit = smoothstep(0.36, 0.78, soft);
  let bend = b + (a.g - 0.5) * 0.28; let band = exp(-bend * bend * 8.5);
  // Subtle dark cosmic dust lanes — calm and smooth, never noisy or blotchy.
  let lane = abs(bend + (f.g - 0.5) * 0.22);
  let dust = max(1.0 - smoothstep(0.03, 0.18, lane), smoothstep(0.54, 0.78, f.r) * 0.65);
  var col = veilTint(d, low.b, mu, sun) * (0.26 + 0.92 * lit + 0.55 * band * (0.4 + 0.6 * f.g));
  // Faint galactic dust haze.
  col += vec3f(0.68, 0.74, 0.82) * band * 0.0065 * (0.45 + 0.55 * a.g);
  // Warm atmospheric scatter on the supernova side of the sky.
  let halo = pow(max(0.0, mu), 3.4);
  col += sun * vec3f(0.028, 0.017, 0.010) * halo * (0.55 + 0.45 * lit);
  return col * mix(vec3f(1.0), vec3f(0.24, 0.25, 0.28), dust) + vec3f(0.0020, 0.0025, 0.0032);
}`);

/** Blend with the last frame where it still agrees with this one: hides the grain of so few steps. */
const settleCode = wgslFn(/* wgsl */`
fn settleGas(uv: vec2f, now: texture_2d<f32>, old: texture_2d<f32>, depthTex: texture_depth_2d, s: sampler, right: vec4f, up: vec4f, fwd: vec4f, was: mat4x4f, moved: vec4f) -> vec4f {
  let dim = vec2i(textureDimensions(now)); let px = vec2i(uv * vec2f(dim));
  let c = textureLoad(now, px, 0);
  // Only neighbours at about the same distance count, or the clear air in front of a ship smears into the sky round it.
  let fd = vec2f(textureDimensions(depthTex)); let k = fd / vec2f(dim);
  let z = log2(textureLoad(depthTex, vec2i((vec2f(px) + 0.5) * k), 0) + 1.0e-7);
  var lo = c; var hi = c; var sum = c; var tot = 1.0;
  for (var x = -1; x <= 1; x++) { for (var y = -1; y <= 1; y++) {
    if (x == 0 && y == 0) { continue; }
    let at = clamp(px + vec2i(x, y), vec2i(0), dim - 1);
    if (abs(log2(textureLoad(depthTex, vec2i((vec2f(at) + 0.5) * k), 0) + 1.0e-7) - z) > 1.6) { continue; }
    let q = textureLoad(now, at, 0);
    lo = min(lo, q); hi = max(hi, q); sum += q; tot += 1.0;
  } }
  let mean = sum / tot;
  let nd = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let d = normalize(fwd.xyz + right.xyz * nd.x * right.w + up.xyz * nd.y * up.w);
  let q = was * vec4f(d * moved.w + moved.xyz, 1.0);
  let w = q.xy / q.w * vec2f(0.5, -0.5) + 0.5;
  if (q.w <= 0.0 || any(w < vec2f(0.0)) || any(w > vec2f(1.0))) {
    // Newly revealed edge: crisp 3x3 depth-aware blend instead of wide blurry 7x7 box.
    var far = vec4f(0.0); var n = 0.0;
    for (var x = -1; x <= 1; x++) { for (var y = -1; y <= 1; y++) {
      let at = clamp(px + vec2i(x, y), vec2i(0), dim - 1);
      if (abs(log2(textureLoad(depthTex, vec2i((vec2f(at) + 0.5) * k), 0) + 1.0e-7) - z) > 1.6) { continue; }
      let g = exp(-0.45 * f32(x * x + y * y)); far += textureLoad(now, at, 0) * g; n += g;
    } }
    return far / n;
  }
  let h = clamp(textureSampleLevel(old, s, w, 0.0), lo, hi);
  return mix(mix(c, mean, 0.08), h, 0.78);
}`);

/** Back to full size, taking each pixel only from low-resolution neighbours at about its own distance. */
const spreadCode = wgslFn(/* wgsl */`
fn spreadGas(uv: vec2f, gas: texture_2d<f32>, depthTex: texture_depth_2d) -> vec4f {
  let fd = vec2f(textureDimensions(depthTex)); let gd = vec2f(textureDimensions(gas));
  let z = log2(textureLoad(depthTex, vec2i(uv * fd), 0) + 1.0e-7);
  let g = uv * gd - 0.5; let i = floor(g); let f = g - i;
  var sum = vec4f(0.0); var tot = 0.0; var best = 1.0e9;
  for (var k = 0; k < 4; k++) {
    let o = vec2f(f32(k & 1), f32(k >> 1));
    let q = clamp(i + o, vec2f(0.0), gd - 1.0);
    let zq = log2(textureLoad(depthTex, vec2i((q + 0.5) / gd * fd), 0) + 1.0e-7);
    let b = mix(1.0 - f, f, o);
    let off = abs(z - zq); best = min(best, off);
    let w = (b.x * b.y + 0.002) / (0.02 + off * off);
    sum += textureLoad(gas, vec2i(q), 0) * w; tot += w;
  }
  if (best > 1.2) {
    // On the very edge of something none of the four may be on this side of it: look one ring further out.
    for (var x = -1; x <= 2; x++) { for (var y = -1; y <= 2; y++) {
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) { continue; }
      let q = clamp(i + vec2f(f32(x), f32(y)), vec2f(0.0), gd - 1.0);
      let off = abs(z - log2(textureLoad(depthTex, vec2i((q + 0.5) / gd * fd), 0) + 1.0e-7));
      let w = 0.2 / (0.02 + off * off);
      sum += textureLoad(gas, vec2i(q), 0) * w; tot += w;
    } }
  }
  return sum / tot;
}`);

const frac = (x: number, l: number) => { const v = x / l; return v - Math.floor(v); };

/** How stone breaks: a tiling block of cells, each one a flat face leaning its own way. rgb: the lean, a: how far to the nearest edge. */
const facetCode = wgslFn(/* wgsl */`
fn facetNoise(c: vec3f) -> vec4f {
  let p = c / ${N}.0; let per = 5.0;
  let q = (p + vec3f(wv(p, 0.0), wv(p, 2.1), wv(p, 4.2)) * 0.016) * per; let i = floor(q);
  var a = 9.0; var b = 9.0; var id = vec3f(0.0);
  for (var x = -1; x <= 1; x++) { for (var y = -1; y <= 1; y++) { for (var z = -1; z <= 1; z++) {
    let o = i + vec3f(f32(x), f32(y), f32(z)); let w = ((o % per) + per) % per; let d = length(o + 0.08 + hf(w) * 0.84 - q);
    if (d < a) { b = a; a = d; id = w; } else if (d < b) { b = d; }
  } } }
  return vec4f(hf(id + 11.0), clamp((b - a) * 2.0, 0.0, 1.0));
}
fn wv(p: vec3f, k: f32) -> f32 { let t = p * 6.2831853; return sin(t.x * 3.0 + k + sin(t.y * 2.0)) * 0.5 + sin(t.y * 4.0 + k * 1.7 + sin(t.z * 3.0)) * 0.3 + sin(t.z * 5.0 + k * 2.3 + sin(t.x * 4.0)) * 0.2; }
fn hf(p: vec3f) -> vec3f {
  var v = vec3<u32>(p) * vec3<u32>(1664525u, 22695477u, 214013u) + vec3<u32>(1013904223u, 1u, 2531011u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v = v ^ (v >> vec3<u32>(16u)); v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v = v ^ (v >> vec3<u32>(16u));
  return vec3f(v & vec3<u32>(65535u)) / 65535.0;
}`);

export class Gas {
  readonly noise = new THREE.Storage3DTexture(N, N, N);
  readonly facets = new THREE.Storage3DTexture(N, N, N);
  private readonly now = this.target();
  private hist = [this.target(), this.target()];
  readonly full: THREE.RenderTarget;
  private readonly march: THREE.QuadMesh;
  private readonly settle: THREE.QuadMesh;
  private readonly spread: THREE.QuadMesh;
  private readonly now4 = Object.fromEntries(['right', 'up', 'fwd', 'away', 'o1', 'o2', 'o3', 'o4', 'r0', 'r1', 'r2', 'r3', 'scales', 'weights', 'p0', 'p1', 'p2', 'h0', 'h1', 'h2', 'b0', 'b1', 'b2', 'wide', 'lamp', 'wave', 'misc', 'starRim', 'starCore', 'eye', 'place', 'other', 'lit', 'thickness'].map((k) => [k, uniform(new THREE.Vector4())])) as unknown as Record<string, { value: THREE.Vector4 }>;
  private readonly land = Object.fromEntries(['landA', 'landB', 'lookA', 'lookB'].map((k) => [k, uniform(new THREE.Matrix4())])) as unknown as Record<string, { value: THREE.Matrix4 }>;
  private readonly air = uniform(new THREE.Vector4(1, 1, 1, 1));
  private readonly toShadow = uniform(new THREE.Matrix4());
  private readonly shade = texture(new THREE.DepthTexture(4, 4, THREE.FloatType));
  /** The sun's widest shadow map, once it has been drawn. */
  shadow: THREE.DirectionalLightShadow | null = null;
  readonly sunlight = new THREE.Vector3(1, 1, 1);
  private readonly was = uniform(new THREE.Matrix4());
  private readonly moved = uniform(new THREE.Vector4());
  private readonly old: ReturnType<typeof texture>;
  private readonly settled: ReturnType<typeof texture>;
  private readonly lastAbs = new THREE.Vector3(NaN);
  private readonly drift = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private frame = 0;
  readonly fury = new Fury();
  /** Rays per screen pixel, each way — high enough for crisp supernova filaments and clean silhouettes. */
  scale = 0.72;

  private target() { return new THREE.RenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }); }

  constructor(private readonly renderer: THREE.WebGPURenderer, depth: THREE.DepthTexture) {
    const { noise, now4: u } = this;
    for (const t of [noise, this.facets]) {
      t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
    }
    this.full = this.target();
    const quad = (node: unknown) => { const m = new THREE.NodeMaterial(); m.fragmentNode = node as never; m.depthTest = m.depthWrite = false; return new THREE.QuadMesh(m); };
    const n3 = texture3D(noise), f3 = texture3D(this.facets), dt = texture(depth) as never;
    const call = (f: unknown, args: Record<string, unknown>) => (f as (a: Record<string, unknown>) => unknown)(args);
    u.starRim.value.set(0.52, 0.72, 0.96, 1.02);
    u.starCore.value.set(1.62, 0.64, 0.20, 1.0);
    this.march = quad(call(marchCode, { uv: uv(), depthTex: dt, n: n3, fac: f3, s: sampler(n3 as never), ...u, ...this.land, air: this.air, toShadow: this.toShadow, shade: this.shade }));
    this.old = texture(this.hist[0].texture);
    this.settled = texture(this.hist[1].texture);
    this.settle = quad(call(settleCode, { uv: uv(), now: texture(this.now.texture), old: this.old, depthTex: dt, s: sampler(this.old as never), right: u.right, up: u.up, fwd: u.fwd, was: this.was, moved: this.moved }));
    this.spread = quad(call(spreadCode, { uv: uv(), gas: this.settled, depthTex: dt }));
  }

  async init() {
    const at = uvec3(instanceIndex.mod(N), instanceIndex.div(N).mod(N), instanceIndex.div(N * N));
    for (const [to, code] of [[this.noise, noiseCode], [this.facets, facetCode]] as const) {
      const make = Fn(() => { textureStore(to, at, (code as unknown as (a: object) => ReturnType<typeof vec4>)({ c: at.toVec3().add(0.5) })).toWriteOnly(); });
      await this.renderer.computeAsync(make().compute(N ** 3));
    }
  }

  /** Apply this run's dying progenitor star genome to the supernova shader. */
  setStar(g: StarGenome) {
    this.now4.starRim.value.set(g.rimTint[0], g.rimTint[1], g.rimTint[2], g.ashScale);
    this.now4.starCore.value.set(g.coreTint[0], g.coreTint[1], g.coreTint[2], 1);
  }

  resize(w: number, h: number) {
    const a = Math.max(8, Math.round(w * this.scale)), b = Math.max(8, Math.round(h * this.scale));
    for (const t of [this.now, ...this.hist]) t.setSize(a, b);
    this.full.setSize(w, h);
  }

  /** The two places nearest you, and how dusty each one is. */
  private dusty(w: OpenWorld, cam: THREE.PerspectiveCamera) {
    const u = this.now4, map = this.shadow?.map?.depthTexture;
    if (map) { this.shade.value = map; this.toShadow.value.copy(this.shadow!.matrix); }
    u.eye.value.set(cam.position.x, cam.position.y, cam.position.z, 0);
    u.lit.value.set(this.sunlight.x, this.sunlight.y, this.sunlight.z, 0);
    u.thickness.value.set(0, 0, 1, 0);
    if (!map) return;
    const off = (s: Site) => Math.hypot(s.pos.x - w.origin.x - cam.position.x, s.pos.y - w.origin.y - cam.position.y, s.pos.z - w.origin.z - cam.position.z);
    const list = w.sites.filter((s) => !s.gone).map((s) => ({ s, r: s.radius * 1.25 + 500, d: off(s) })).filter((o) => o.d < o.r + 5200).sort((a, b) => a.d - a.r - b.d + b.r);
    list.slice(0, 2).forEach(({ s, r }, i) => {
      (i ? u.other : u.place).value.set(s.pos.x - w.origin.x - cam.position.x, s.pos.y - w.origin.y - cam.position.y, s.pos.z - w.origin.z - cam.position.z, r);
      u.thickness.value.setComponent(i, DUSTY[s.kind] * (s.region === 'dust' ? 1.6 : 1));
    });
  }

  /** Tell the shader which regions are near, measured from the camera, using each region's unique continuous BiomeGenome. */
  private lands(w: OpenWorld, x: number, y: number, z: number) {
    const { landA, landB, lookA, lookB } = this.land, sky = this.air.value, k = [0, 0, 0]; let sum = 0, near = 0, veil = 0;
    w.regions.forEach((g, i) => {
      const at = i < 4 ? landA : landB, look = i < 4 ? lookA : lookB, o = (i & 3) * 4, l = g.genome, dx = g.pos.x - x, dy = g.pos.y - y, dz = g.pos.z - z, d = Math.hypot(dx, dy, dz);
      if (!i) near = d;
      at.value.elements.splice(o, 4, dx, dy, dz, near);
      look.value.elements.splice(o, 4, ...l.gas, l.more);
      const f = Math.exp((near - d) / 40000); sum += f; l.air.forEach((c, j) => { k[j] += c * f; }); veil += l.veil * f;
    });
    sky.set(k[0] / sum, k[1] / sum, k[2] / sum, veil / sum);
  }

  /** Where the camera sits in each size of noise. Done here in double precision; the GPU never sees a large number. */
  render(w: OpenWorld, cam: THREE.PerspectiveCamera, dt: number, sun: number) {
    const u = this.now4, e = cam.matrixWorld.elements, tan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const x = cam.position.x + w.origin.x, y = cam.position.y + w.origin.y, z = cam.position.z + w.origin.z;
    u.right.value.set(e[0], e[1], e[2], tan * cam.aspect);
    u.up.value.set(e[4], e[5], e[6], tan);
    u.fwd.value.set(-e[8], -e[9], -e[10], cam.near);
    const D = Math.hypot(x - w.star.x, y - w.star.y, z - w.star.z), gap = D - w.radius;
    if (this.axis.lengthSq() === 0) this.axis.set(-w.star.x, -w.star.y, -w.star.z).normalize();
    u.away.value.set((x - w.star.x) / D, (y - w.star.y) / D, (z - w.star.z) / D, D);
    // Gas creeps on its own a little, so even hanging still nothing is frozen.
    this.drift.addScaledVector(this.axis, dt * 34);
    const put = (v: THREE.Vector4, l: number, k: number, wv: number) => v.set(frac(x - this.drift.x * k, l), frac(y - this.drift.y * k, l), frac(z - this.drift.z * k, l), wv);
    this.frame = (this.frame + 1) % 64;
    put(u.o1.value, 1500000, 1, gap); put(u.o2.value, 96000, 1, w.time); put(u.o3.value, 15000, 0.8, this.frame); put(u.o4.value, 2600, 0.6, w.heat);
    const f = this.fury;
    f.update(w, cam.position, dt);
    f.offsets.forEach((o, k) => u[`r${k}`].value.copy(o));
    u.scales.value.copy(f.scales); u.weights.value.copy(f.weights);
    f.plumes.forEach((q, k) => { u[`p${k}`].value.copy(q.at); u[`h${k}`].value.copy(q.how); });
    f.bolts.forEach((q, k) => u[`b${k}`].value.copy(q.at));
    u.wide.value.set(f.bolts[0].wide, f.bolts[1].wide, f.bolts[2].wide, 0);
    // From far off you can see round the edge of it, into black. Closer in, its arms reach past you on every side.
    u.lamp.value.set(SIDE.x, SIDE.y, SIDE.z, 0.03 + 0.24 * THREE.MathUtils.smoothstep(w.heat, 0, 0.6));
    this.lands(w, x, y, z);
    this.dusty(w, cam);
    const near = w.waves.map((r) => r - w.radius).slice(-3);
    u.wave.value.set(near[0] ?? 0, near[1] ?? 0, near[2] ?? 0, 0);
    u.misc.value.set(this.now.width, this.now.height, sun, 0.35 + 0.9 * w.heat);

    // How the camera moved since the last frame, for finding each pixel's past.
    if (Number.isNaN(this.lastAbs.x)) this.lastAbs.set(x, y, z);
    this.moved.value.set(x - this.lastAbs.x, y - this.lastAbs.y, z - this.lastAbs.z, 24000);
    this.lastAbs.set(x, y, z);

    const r = this.renderer, back = r.getRenderTarget();
    r.setRenderTarget(this.now); this.march.render(r);
    const [a, b] = this.hist;
    this.old.value = a.texture; this.settled.value = b.texture;
    r.setRenderTarget(b); this.settle.render(r);
    r.setRenderTarget(this.full); this.spread.render(r);
    r.setRenderTarget(back);
    this.hist = [b, a];
    // Rotation only: the position part travels in `moved`.
    this.was.value.copy(cam.matrixWorldInverse).setPosition(0, 0, 0).premultiply(cam.projectionMatrix);
  }
}
/** How much light a hundred metres of each kind of place takes out. */
const DUSTY: Record<SiteKind, number> = { canyon: 1 / 6800, belt: 1 / 15000, wreck: 1 / 20000, graveyard: 1 / 17000, station: 1 / 22000 };
/** Banks of gas are lit from this side as well as from the star. */
const SIDE = new THREE.Vector3(0.85, 0.75, -0.2);
export const START_GAP = O.front.gap;
