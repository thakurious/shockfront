import * as THREE from 'three/webgpu';
import { Fn, atan, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cross, dot, exp, float, instancedBufferAttribute, length, max, mix, normalize, positionGeometry, smoothstep, step, texture3D, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import { glowOf } from './debris';

type F = THREE.Node<'float'>;
type V4 = THREE.Node<'vec4'>;
type Noise = THREE.Storage3DTexture;
const attr = (cap: number) => new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
/** Quads, one per kind; `x` runs along (0 to 1), `y` across (-1 to 1), `z` is which quad. */
function quads(kinds: number) {
  const g = new THREE.InstancedBufferGeometry(), pos: number[] = [], idx: number[] = [];
  for (let k = 0; k < kinds; k++) { const o = pos.length / 3; pos.push(0, -1, k, 1, -1, k, 1, 1, k, 0, 1, k); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return g;
}

/** A ring of slots written once each and then flown by the GPU: only what's new is sent. */
class Ring {
  readonly at: THREE.InstancedBufferAttribute[];
  private head = 0; private from = 0; private written = 0;
  readonly now = uniform(0);
  constructor(readonly cap: number, n: number) { this.at = Array.from({ length: n }, () => attr(cap)); }
  nodes() { return this.at.map((x) => instancedBufferAttribute(x, 'vec4')) as unknown as V4[]; }
  put(...rows: number[][]) { rows.forEach((r, k) => (this.at[k].array as Float32Array).set(r, this.head * 4)); this.head = (this.head + 1) % this.cap; this.written++; }
  shift(by: THREE.Vector3, ...which: number[]) { for (const k of which) { const p = this.at[k].array; for (let i = 0; i < p.length; i += 4) { p[i] += by.x; p[i + 1] += by.y; p[i + 2] += by.z; } } this.written = this.cap; }
  send(now: number) {
    this.now.value = now;
    if (!this.written) return;
    const n = Math.min(this.written, this.cap), wraps = this.from + n > this.cap;
    for (const x of this.at) { x.clearUpdateRanges(); if (n < this.cap) { x.addUpdateRange(this.from * 4, (wraps ? this.cap - this.from : n) * 4); if (wraps) x.addUpdateRange(0, (this.from + n - this.cap) * 4); } x.needsUpdate = true; }
    this.from = this.head; this.written = 0;
  }
}

/**
 * Burning propellant leaving a barrel. It lives for three or four frames: a white root, a torn orange cone thrown ahead,
 * and flat jets out of the sides where the muzzle brake lets go of it.
 */
export class Flashes {
  readonly mesh: THREE.Mesh;
  private readonly ring = new Ring(96, 4);
  private until = 0;

  constructor(noise: Noise) {
    const g = quads(2), [a, b, c, d] = this.ring.nodes();
    g.instanceCount = this.ring.cap;
    const age = this.ring.now.sub(a.w), k = age.div(c.x.max(0.001)), alive = step(0, age).mul(step(k, 1));
    const root = a.xyz.add(d.xyz.mul(age)), eye = normalize(cameraPosition.sub(root)), side = normalize(cross(b.xyz, eye).add(vec3(1e-4, 0, 0))), p = positionGeometry;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    m.vertexNode = Fn(() => {
      const long = c.y.mul(k.mul(0.5).add(0.75)), strip = root.add(b.xyz.mul(p.x.mul(long))).add(side.mul(p.y).mul(long).mul(0.42));
      const right = normalize(cross(vec3(0.13, 0.99, 0), eye)), up = cross(eye, right), wide = c.y.mul(0.52).mul(k.mul(0.7).add(0.6));
      const disc = root.add(eye.mul(0.15)).add(right.mul(p.x.mul(2).sub(1)).add(up.mul(p.y)).mul(wide));
      return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(mix(strip, disc, p.z), 1))).mul(alive);
    })();
    const at = varying(p), kk = varying(k), seed = varying(c.z), power = varying(c.w), along = varying(dot(b.xyz, eye));
    m.colorNode = Fn(() => {
      const u = at.x, y = at.y, fade = float(1).sub(kk).max(0).toVar();
      const n = texture3D(noise, vec3(u.mul(0.5).sub(kk.mul(0.35)), y.mul(0.42), seed), 0).toVar(), f = texture3D(noise, vec3(u.mul(1.7).sub(kk.mul(0.6)), y.mul(1.3), seed.add(0.4)), 0).toVar();
      // The cone: narrow at the barrel, swelling at once, its edge torn into tongues.
      const wide = u.pow(0.55).mul(0.72).add(0.1), edge = y.abs().div(wide).add(n.x.sub(0.5).mul(1.15)).add(f.x.sub(0.5).mul(0.5));
      const body = smoothstep(1, 0.25, edge).mul(smoothstep(1, 0.35, u.add(n.y.sub(0.5).mul(0.9)).add(f.y.sub(0.5).mul(0.35))));
      const heat = body.mul(float(1.12).sub(u.mul(0.62))).mul(fade.pow(0.6)).mul(f.z.mul(0.5).add(0.72));
      const spear = exp(y.mul(y).mul(-60)).mul(exp(u.mul(-3.2))).mul(fade);
      const jet = glowOf(heat.mul(0.95) as unknown as F).add(vec3(2.4, 2, 1.6).mul(spear)).mul(smoothstep(1, 0.9, along.abs()));
      // Side jets, seen from anywhere: a few uneven spokes.
      const q = vec2(u.mul(2).sub(1), y), r = length(q), ang = atan(q.y, q.x), spokes = texture3D(noise, vec3(ang.cos().mul(0.55), ang.sin().mul(0.55), seed.mul(1.7)), 0).x, reach = spokes.sub(0.3).mul(2).clamp(0.12, 1).pow(1.6);
      const star = smoothstep(reach, reach.mul(0.15), r.add(f.x.sub(0.5).mul(0.16))).mul(fade).mul(0.85), halo = smoothstep(1, 0, r).pow(3).mul(fade).mul(0.2);
      const burst = glowOf(star as unknown as F).add(vec3(1.5, 0.8, 0.38).mul(halo));
      return mix(jet, burst, at.z).mul(power);
    })();
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6; this.mesh.visible = false;
  }

  /** `size` is how far the flame reaches. */
  add(p: THREE.Vector3, dir: THREE.Vector3, size: number, life: number, power: number, vel: THREE.Vector3) {
    this.ring.put([p.x, p.y, p.z, this.ring.now.value as number], [dir.x, dir.y, dir.z, 0], [life, size, Math.random() * 9, power], [vel.x, vel.y, vel.z, 0]);
    this.until = (this.ring.now.value as number) + life;
  }
  shift(by: THREE.Vector3) { this.ring.shift(by, 0); }
  update(now: number) { this.ring.send(now); this.mesh.visible = now <= this.until; }
}

export interface Puff { from?: number; to: number; life: number; vel?: THREE.Vector3; drag?: number; /** 0 is soot, 1 is steam or pale dust. */ pale?: number; hot?: number; thick?: number }
/** Small smoke: gun smoke, dust off a hit, the stain a shell leaves where it burst. Each is a ball of noise lit by the star, flown by the GPU. */
export class Puffs {
  readonly mesh: THREE.Mesh;
  private readonly ring = new Ring(1100, 4);
  private until = 0;

  constructor(noise: Noise, sun: V4, sunCol: V4, amb: V4) {
    const g = quads(1), [a, b, c, d] = this.ring.nodes(), p = positionGeometry;
    g.instanceCount = this.ring.cap;
    const age = this.ring.now.sub(a.w), k = age.div(b.w.max(0.001)), alive = step(0, age).mul(step(k, 1));
    const drag = d.y.max(0.01), at0 = a.xyz.add(b.xyz.mul(float(1).sub(exp(drag.mul(age).negate())).div(drag))), size = mix(c.y, c.x, float(1).sub(exp(age.mul(-5)))).mul(k.mul(0.45).add(1));
    const vp = cameraViewMatrix.mul(vec4(at0, 1)), corner = vec2(p.x.mul(2).sub(1), p.y);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    m.vertexNode = Fn(() => cameraProjectionMatrix.mul(vec4(vp.xy.add(corner.mul(size).mul(alive)), vp.z.add(size.mul(0.2)), 1)))();
    const at = varying(corner), kk = varying(k), seed = varying(c.z), look = varying(vec4(c.w, d.x, d.z, age)), near = varying(smoothstep(1.2, 5, vp.z.negate()));
    const light = varying(normalize(cameraViewMatrix.mul(vec4(sun.xyz, 0)).xyz));
    m.fragmentNode = Fn(() => {
      const r = length(at), round = float(1).sub(r.mul(r)).max(0).toVar(), z = round.sqrt();
      // Cut the ball open where you look into it, so it isn't the same picture turned round.
      const q = vec3(at, z.mul(0.6)).mul(0.27).add(vec3(seed, seed.mul(1.7), seed.mul(0.6))).toVar(), n = texture3D(noise, q.add(vec3(0, kk.mul(0.05), 0)), 0).toVar(), f = texture3D(noise, q.mul(2.6).sub(vec3(0, kk.mul(0.12), 0)), 0).toVar();
      const bite = n.x.mul(0.86).add(f.x.mul(0.26)), body = smoothstep(0.0, 0.55, round.mul(1.5).sub(float(1).sub(bite).mul(kk.mul(0.7).add(1.45))).add(0.2)).toVar();
      const alpha = body.mul(float(1).sub(kk).pow(1.85)).mul(look.z).mul(0.54).mul(near).clamp(0, 0.72).toVar();
      const lean = normalize(vec3(at, z).add(vec3(n.y.sub(0.5), n.z.sub(0.5), 0).mul(1.1))), to = dot(lean, light), lit = to.mul(0.55).add(0.45).max(0.04).mul(f.y.mul(0.6).add(0.6));
      const through = light.z.negate().max(0).pow(3).mul(float(1).sub(body.mul(0.7))).mul(1.6);
      const colour = mix(vec3(0.045, 0.042, 0.04), vec3(0.3, 0.285, 0.265), look.x).mul(sunCol.xyz.mul(lit.add(through)).add(amb.xyz));
      const fire = glowOf(look.y.mul(exp(look.w.mul(-12))).mul(f.x.mul(0.8).add(0.55)).clamp(0, 1.1) as unknown as F).mul(body);
      return vec4(colour.mul(alpha).add(fire.mul(near)), alpha);
    })();
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 3; this.mesh.visible = false;
  }

  add(p: THREE.Vector3, o: Puff) {
    const w = o.vel;
    this.ring.put([p.x, p.y, p.z, this.ring.now.value as number], [w?.x ?? 0, w?.y ?? 0, w?.z ?? 0, o.life], [o.to, o.from ?? o.to * 0.25, Math.random() * 7, o.pale ?? 0.4], [o.hot ?? 0, o.drag ?? 1.2, o.thick ?? 0.8, 0]);
    this.until = Math.max(this.until, (this.ring.now.value as number) + o.life);
  }
  shift(by: THREE.Vector3) { this.ring.shift(by, 0); }
  update(now: number) { this.ring.send(now); this.mesh.visible = now <= this.until; }
}

/** The channel a railgun slug burns: a line too bright to look at for a twentieth of a second, then metal vapour swelling, tearing and cooling. */
export class Wakes {
  readonly mesh: THREE.Mesh;
  private readonly ring = new Ring(320, 3);
  private until = 0;
  readonly pixel = uniform(0.0012);

  constructor(noise: Noise, sunCol: V4, amb: V4) {
    const g = quads(1), [a, b, c] = this.ring.nodes(), p = positionGeometry;
    g.instanceCount = this.ring.cap;
    const age = this.ring.now.sub(a.w), k = age.div(c.z.max(0.001)), alive = step(0, age).mul(step(k, 1));
    const way = b.xyz.sub(a.xyz), long = length(way).max(1e-3), dir = way.div(long), at0 = mix(a.xyz, b.xyz, p.x), off = cameraPosition.sub(at0), far = length(off), side = normalize(cross(dir, off).add(vec3(1e-5, 0, 0)));
    const wide = c.x.mul(float(1).sub(exp(age.mul(-1.3))).mul(2.5).add(0.22)), half = max(wide.mul(2.1), far.mul(this.pixel).mul(4));
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    m.vertexNode = Fn(() => cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(at0.add(side.mul(p.y).mul(half).mul(alive)), 1))))();
    const lat = varying(p.y.mul(half)), s = varying(b.w.add(p.x.mul(long))), t = varying(age), kk = varying(k), R = varying(wide), px = varying(far.mul(this.pixel)), foe = varying(c.w), power = varying(c.y);
    m.fragmentNode = Fn(() => {
      const thin = max(px.mul(1.3), 0.06), core = exp(lat.div(thin).pow(2).negate()).mul(exp(t.mul(-26))).mul(10).add(exp(lat.abs().div(thin.mul(6)).negate()).mul(exp(t.mul(-34))).mul(0.55));
      const n = texture3D(noise, vec3(s.mul(0.021), t.mul(0.12), foe.mul(0.3)), 0).toVar(), bend = n.x.sub(0.5).mul(R).mul(2.2).mul(smoothstep(0, 0.7, t));
      const y = lat.add(bend).div(R), f = texture3D(noise, vec3(s.mul(0.075), y.mul(0.16).add(t.mul(0.08)), 0.3), 0).toVar(), h = texture3D(noise, vec3(s.mul(0.31), y.mul(0.5), t.mul(0.2)), 0).toVar();
      const body = smoothstep(1, 0.05, y.abs().add(float(1).sub(f.x).mul(0.75)).add(float(1).sub(h.x).mul(0.4)).add(kk.mul(0.5)).sub(0.35)).toVar();
      const cool = exp(t.mul(-4.2)), alpha = body.mul(float(1).sub(kk).pow(1.8)).mul(0.62).mul(power).clamp(0, 1).toVar();
      const hot = glowOf(cool.mul(f.y.mul(0.7).add(0.5)).mul(0.95) as unknown as F).mul(body).mul(smoothstep(1, 0.3, y.abs()));
      const plasma = mix(vec3(0.42, 0.62, 1.5), vec3(1.5, 0.42, 0.2), foe).mul(exp(t.mul(-9))).mul(exp(y.mul(y).mul(-1.4))).mul(h.z.pow(2).mul(1.9).add(0.12)).mul(1.1);
      const smoke = vec3(0.2, 0.19, 0.18).mul(sunCol.xyz.mul(f.y.mul(0.7).add(0.35)).add(amb.xyz));
      return vec4(mix(vec3(0.86, 0.93, 1.15), vec3(1.2, 0.72, 0.55), foe).mul(core).add(hot).add(plasma).mul(power).add(smoke.mul(alpha)), alpha);
    })();
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; this.mesh.visible = false;
  }

  /** Straight runs are one piece; it's only cut where something bent it. */
  add(path: THREE.Vector3[], width: number, power: number, foe: boolean, life: number) {
    const now = this.ring.now.value as number, d1 = new THREE.Vector3(), d2 = new THREE.Vector3();
    let from = 0, dist = 0;
    for (let i = 1; i < path.length; i++) {
      const last = i === path.length - 1;
      if (!last && i - from < 14 && d1.subVectors(path[i], path[from]).normalize().dot(d2.subVectors(path[i + 1], path[i]).normalize()) > 0.99995) continue;
      const a = path[from], b = path[i];
      this.ring.put([a.x, a.y, a.z, now], [b.x, b.y, b.z, dist], [width, power, life, Number(foe)]);
      dist += a.distanceTo(b); from = i;
    }
    this.until = Math.max(this.until, now + life);
  }
  shift(by: THREE.Vector3) { this.ring.shift(by, 0, 1); }
  update(now: number) { this.ring.send(now); this.mesh.visible = now <= this.until; }
}

const MAX = 700;
/** Shells in flight: a burning base, a needle of light behind it, and a small glare for when it's coming straight at you. */
export class Tracers {
  readonly mesh: THREE.Mesh;
  private n = 0;
  private readonly at = [attr(MAX), attr(MAX), attr(MAX)];
  readonly pixel = uniform(0.0012);

  constructor() {
    const g = quads(2), [a, b, c] = this.at.map((x) => instancedBufferAttribute(x, 'vec4')) as unknown as V4[], p = positionGeometry;
    g.instanceCount = 0;
    const off = cameraPosition.sub(a.xyz), far = length(off), eye = off.div(far), side = normalize(cross(b.xyz, eye).add(vec3(1e-4, 0, 0))), least = far.mul(this.pixel).mul(1.1), wide = max(a.w, least);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    m.vertexNode = Fn(() => {
      const strip = a.xyz.sub(b.xyz.mul(p.x.mul(b.w))).add(b.xyz.mul(wide)).add(side.mul(p.y).mul(wide).mul(2.2));
      const right = normalize(cross(vec3(0.07, 0.99, 0.05), eye)), up = cross(eye, right), disc = a.xyz.add(right.mul(p.x.mul(2).sub(1)).add(up.mul(p.y)).mul(wide).mul(3.4));
      return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(mix(strip, disc, p.z), 1)));
    })();
    const at = varying(p), col = varying(c.xyz), dim = varying(a.w.div(wide).clamp(0.35, 1));
    const y = at.y, u = at.x, tail = float(1).sub(u), needle = exp(y.mul(y).mul(-26)).mul(tail.pow(1.6)), glow = exp(y.mul(y).mul(-4.5)).mul(tail.pow(3)).mul(0.22);
    const r = length(vec2(u.mul(2).sub(1), y)), dot_ = exp(r.mul(r).mul(-34)).mul(1.4).add(smoothstep(1, 0, r).pow(4).mul(0.16));
    // White where it's hottest, its own colour round that.
    m.colorNode = mix(mix(col, vec3(1).mul(max(col.x, col.y)), needle.mul(0.55)).mul(needle).add(col.mul(glow)), mix(col, vec3(1).mul(max(col.x, col.y)), dot_.clamp(0, 1).mul(0.6)).mul(dot_), at.z).mul(dim);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
  }

  begin() { this.n = 0; }
  add(p: THREE.Vector3, dir: THREE.Vector3, long: number, width: number, col: readonly [number, number, number]) {
    if (this.n >= MAX) return;
    const i = this.n++ * 4, [a, b, c] = this.at.map((x) => x.array as Float32Array);
    a[i] = p.x; a[i + 1] = p.y; a[i + 2] = p.z; a[i + 3] = width; b[i] = dir.x; b[i + 1] = dir.y; b[i + 2] = dir.z; b[i + 3] = long; c[i] = col[0]; c[i + 1] = col[1]; c[i + 2] = col[2];
  }
  end() {
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const x of this.at) { x.clearUpdateRanges(); x.addUpdateRange(0, this.n * 4); x.needsUpdate = true; }
  }
}
