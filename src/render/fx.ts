import * as THREE from 'three/webgpu';
import {
  Fn, abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, exp, float, instancedBufferAttribute, length, mod, mix, mx_noise_float,
  normalView, normalize, positionGeometry, positionViewDirection, smoothstep, step, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { RGB } from './palette';

const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide } as const;

function quadInstances(count: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = count;
  return g;
}

/**
 * Sparks and glows. A particle is written once when it's born and the GPU works out where it is
 * from its age, so thousands of them cost almost nothing per frame.
 */
export class Particles {
  readonly mesh: THREE.Mesh;
  private readonly cap = 14000;
  private head = 0;
  private from = 0;
  private written = 0;
  private readonly a = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4);
  private readonly b = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4);
  private readonly c = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4);
  private readonly d = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 2), 2);
  private readonly now = uniform(0);

  constructor() {
    const mat = new THREE.MeshBasicNodeMaterial(additive);
    for (const x of [this.a, this.b, this.c, this.d]) x.setUsage(THREE.DynamicDrawUsage);
    const a = instancedBufferAttribute<'vec4'>(this.a, 'vec4'), b = instancedBufferAttribute<'vec4'>(this.b, 'vec4');
    const c = instancedBufferAttribute<'vec4'>(this.c, 'vec4'), d = instancedBufferAttribute<'vec2'>(this.d, 'vec2');
    const age = this.now.sub(a.w), life = b.w.max(0.001), k = age.div(life);
    const alive = step(0, age).mul(step(k, 1));
    const corner = positionGeometry.xy;
    mat.vertexNode = Fn(() => {
      const decay = exp(d.y.mul(age).negate());
      const p = a.xyz.add(b.xyz.mul(float(1).sub(decay).div(d.y)));
      const vp = cameraViewMatrix.mul(vec4(p, 1)).toVar();
      const vv = cameraViewMatrix.mul(vec4(b.xyz.mul(decay), 0)).xyz;
      const speed = length(vv.xy).max(0.0001), dir = vec2(vv.xy.div(speed));
      const stretch = speed.mul(d.x);
      // Sparks shrink as they cool; glows (no stretch) swell a little as they fade.
      const size = c.w.mul(mix(float(0.7).add(k.mul(0.6)), float(1).sub(k), step(0.0001, d.x))).mul(alive);
      const off = dir.mul(corner.x.mul(size.add(stretch.mul(alive)))).add(vec2(dir.y.negate(), dir.x).mul(corner.y).mul(size));
      vp.xy.addAssign(off);
      return cameraProjectionMatrix.mul(vp);
    })();
    const uvv = varying(corner), fade = varying(float(1).sub(k).clamp(0, 1)), col = varying(c.xyz);
    const r = length(uvv);
    mat.colorNode = col.mul(fade.mul(fade));
    mat.opacityNode = smoothstep(1, 0, r).pow(1.8);
    this.mesh = new THREE.Mesh(quadInstances(this.cap), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, col: RGB, gain: number, size: number, stretch = 0, drag = 1.5) {
    const i = this.head;
    this.a.array.set([x, y, z, this.now.value], i * 4);
    this.b.array.set([vx, vy, vz, life], i * 4);
    this.c.array.set([col[0] * gain, col[1] * gain, col[2] * gain, size], i * 4);
    this.d.array.set([stretch, Math.max(0.01, drag)], i * 2);
    this.head = (i + 1) % this.cap;
    this.written++;
  }

  burst(p: THREE.Vector3, n: number, speed: number, life: number, col: RGB, o: { gain?: number; size?: number; stretch?: number; drag?: number; dir?: THREE.Vector3; cone?: number; vel?: THREE.Vector3; from?: number } = {}) {
    const { gain = 1, size = 0.18, stretch = 0.022, drag = 1.8, dir, cone = 1, vel, from = 0 } = o;
    for (let i = 0; i < n; i++) {
      const z = Math.random() * 2 - 1, a = Math.random() * 6.283, r = Math.sqrt(1 - z * z);
      let x = r * Math.cos(a), y = z, w = r * Math.sin(a);
      if (dir) {
        x = dir.x + x * cone; y = dir.y + y * cone; w = dir.z + w * cone;
        const l = Math.hypot(x, y, w) || 1;
        x /= l; y /= l; w /= l;
      }
      const s = speed * (0.25 + Math.random() * 0.75);
      this.spawn(p.x + x * from, p.y + y * from, p.z + w * from, x * s + (vel?.x ?? 0), y * s + (vel?.y ?? 0), w * s + (vel?.z ?? 0),
        life * (0.4 + Math.random() * 0.6), col, gain * (0.6 + Math.random() * 0.6), size * (0.6 + Math.random() * 0.8), stretch, drag);
    }
  }

  glow(p: THREE.Vector3, size: number, life: number, col: RGB, gain = 1, vel?: THREE.Vector3) {
    this.spawn(p.x, p.y, p.z, vel?.x ?? 0, vel?.y ?? 0, vel?.z ?? 0, life, col, gain, size, 0, 0.5);
  }

  /** Move everything alive, for when the world is re-centred on the player. */
  shift(by: THREE.Vector3) {
    const p = this.a.array;
    for (let i = 0; i < p.length; i += 4) { p[i] += by.x; p[i + 1] += by.y; p[i + 2] += by.z; }
    this.written = this.cap;
  }

  /** Call once a frame, after spawning: uploads only what's new. */
  update(now: number) {
    this.now.value = now;
    if (!this.written) return;
    const n = Math.min(this.written, this.cap), wraps = this.from + n > this.cap;
    for (const x of [this.a, this.b, this.c, this.d]) {
      x.clearUpdateRanges();
      const s = x.itemSize;
      if (n < this.cap) {
        x.addUpdateRange(this.from * s, (wraps ? this.cap - this.from : n) * s);
        if (wraps) x.addUpdateRange(0, (this.from + n - this.cap) * s);
      }
      x.needsUpdate = true;
    }
    this.from = this.head;
    this.written = 0;
  }
}

/** Every glowing line in the game (beams, tether, sight lines, engine trails) rebuilt each frame into one mesh. */
export class Ribbons {
  readonly mesh: THREE.Mesh;
  private readonly max = 9000;
  private readonly pos = new THREE.BufferAttribute(new Float32Array(this.max * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly col = new THREE.BufferAttribute(new Float32Array(this.max * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly geo = new THREE.BufferGeometry();
  private n = 0;
  private readonly t = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly e = new THREE.Vector3();

  constructor() {
    const idx = new Uint32Array((this.max / 2) * 6);
    for (let i = 0; i < this.max / 2 - 1; i++) idx.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2], i * 6);
    this.geo.setAttribute('position', this.pos);
    this.geo.setAttribute('tint', this.col);
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.MeshBasicNodeMaterial(additive);
    const tint = attribute<'vec4'>('tint', 'vec4'), edge = float(1).sub(abs(tint.w));
    mat.colorNode = tint.xyz.mul(edge.pow(2).add(edge.pow(8).mul(1.5)));
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  begin() { this.n = 0; }

  /** `shade(f)` gives [width, brightness] at fraction f along the line. */
  add(pts: THREE.Vector3[], count: number, eye: THREE.Vector3, col: RGB, shade: (f: number) => [number, number]) {
    if (count < 2 || this.n + count * 2 + 4 > this.max) return;
    for (let i = 0; i < count; i++) {
      this.t.subVectors(pts[Math.min(count - 1, i + 1)], pts[Math.max(0, i - 1)]);
      this.e.subVectors(eye, pts[i]);
      this.s.crossVectors(this.t, this.e).normalize();
      const [w, b] = shade(i / (count - 1));
      // Zero-width copies at both ends break the strip from its neighbours.
      if (i === 0) this.put(pts[i], 0, col, 0);
      this.put(pts[i], w, col, b);
      if (i === count - 1) this.put(pts[i], 0, col, 0);
    }
  }

  private put(p: THREE.Vector3, w: number, c: RGB, b: number) {
    for (const side of [-1, 1]) {
      const i = this.n++, x = this.s, k = side * w;
      this.pos.array.set([p.x + x.x * k, p.y + x.y * k, p.z + x.z * k], i * 3);
      this.col.array.set([c[0] * b, c[1] * b, c[2] * b, side], i * 4);
    }
  }

  end() {
    this.mesh.visible = this.n > 0;
    this.geo.setDrawRange(0, Math.max(0, (this.n / 2 - 1) * 6));
    for (const a of [this.pos, this.col]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }
  }
}

/** Fine dust that wraps around the camera and streaks with your speed: most of the sense of motion. */
export class Dust {
  readonly mesh: THREE.Mesh;
  readonly vel = uniform(new THREE.Vector3());
  readonly gain = uniform(0.75);

  constructor() {
    const n = 1100, size = 130, seed = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i++) seed[i] = Math.random() * (i % 4 === 3 ? 1 : size);
    const s = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(seed, 4), 'vec4');
    const mat = new THREE.MeshBasicNodeMaterial(additive);
    const world = mod(s.xyz.sub(cameraPosition).add(size * 1000), size).sub(size / 2).add(cameraPosition);
    const dist = length(world.sub(cameraPosition));
    const c = positionGeometry.xy;
    mat.vertexNode = Fn(() => {
      const vp = cameraViewMatrix.mul(vec4(world, 1)).toVar();
      const half = cameraViewMatrix.mul(vec4(this.vel.mul(0.013), 0)).xyz.toVar();
      const len = length(half.xy).max(0.0001), dir = half.xy.div(len), w = s.w.mul(0.035).add(0.025);
      vp.xyz.addAssign(half.mul(c.x));
      vp.xy.addAssign(dir.mul(c.x).mul(w).add(vec2(dir.y.negate(), dir.x).mul(c.y).mul(w)));
      return cameraProjectionMatrix.mul(vp);
    })();
    const v = varying(c), fade = varying(smoothstep(size / 2, size / 4, dist).mul(smoothstep(3, 12, dist)));
    mat.colorNode = vec3(0.85, 0.72, 0.62).mul(fade).mul(this.gain);
    mat.opacityNode = float(1).sub(v.y.abs()).mul(float(1).sub(v.x.abs()));
    this.mesh = new THREE.Mesh(quadInstances(n), mat);
    this.mesh.frustumCulled = false;
  }
}

/** Expanding shells for explosions. */
export class Shells {
  readonly group = new THREE.Group();
  private items: { mesh: THREE.Mesh; t: number; life: number; radius: number }[] = [];

  constructor() {
    const gain = uniform(new THREE.Vector3()).onObjectUpdate(({ object }: { object: THREE.Object3D | null }) => object!.userData.tint as THREE.Vector3);
    const mat = new THREE.MeshBasicNodeMaterial(additive);
    const rim = float(1).sub(normalize(normalView).dot(positionViewDirection).abs());
    // Fades out again right at the outline, and breaks up with noise: a shock wave, not a glass ball.
    const torn = mx_noise_float(positionGeometry.mul(5)).mul(0.7).add(0.6).clamp(0, 1.2);
    mat.colorNode = gain.mul(smoothstep(0.45, 0.9, rim).mul(smoothstep(1, 0.86, rim)).mul(torn).mul(0.8));
    const geo = new THREE.IcosahedronGeometry(1, 12);
    for (let i = 0; i < 12; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.userData = { tint: new THREE.Vector3(), base: new THREE.Vector3() };
      this.group.add(mesh);
      this.items.push({ mesh, t: 1, life: 1, radius: 1 });
    }
  }

  add(p: THREE.Vector3, radius: number, life: number, col: RGB, gain = 1) {
    const it = this.items.reduce((x, y) => (x.t / x.life > y.t / y.life ? x : y));
    it.t = 0; it.life = life; it.radius = radius;
    it.mesh.position.copy(p);
    it.mesh.visible = true;
    (it.mesh.userData.base as THREE.Vector3).set(...col).multiplyScalar(gain);
  }

  update(dt: number) {
    for (const it of this.items) {
      if (!it.mesh.visible) continue;
      it.t += dt;
      const k = it.t / it.life;
      if (k >= 1) { it.mesh.visible = false; continue; }
      it.mesh.scale.setScalar(it.radius * (1 - (1 - k) ** 3) + 0.1);
      (it.mesh.userData.tint as THREE.Vector3).copy(it.mesh.userData.base as THREE.Vector3).multiplyScalar((1 - k) ** 2);
    }
  }
}
