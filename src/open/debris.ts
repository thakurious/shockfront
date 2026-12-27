import * as THREE from 'three/webgpu';
import { retire } from '../render/retire';
import { Fn, attribute, cameraProjectionMatrix, cameraViewMatrix, cross, exp, float, frontFacing, instancedBufferAttribute, length, mix, normalLocal, normalGeometry, positionGeometry, select, smoothstep, step, texture3D, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { RGB } from '../render/palette';
import { rockGeometry } from './assets';

const v = new THREE.Vector3(), v2 = new THREE.Vector3(), q = new THREE.Quaternion();
const dyn = (a: THREE.InstancedBufferAttribute) => a.setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
type F = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;

/** The colour of hot metal at a temperature: 1 is welding white, 0.6 orange, 0.3 the last dull red. */
export const glowOf = (t: F) => vec3(t.pow(2.2).mul(5.5), t.pow(3.7).mul(3.1), t.pow(5.6).mul(1.7)) as unknown as V3;

/**
 * Bits of burning metal. Nothing slows them down out here, so they fly straight and only cool: white, orange, red, gone.
 * What you see of each is the streak it draws while the shutter is open. Written once; the GPU does the rest.
 */
export class Embers {
  readonly mesh: THREE.Mesh;
  private readonly cap = 16000;
  private head = 0;
  private from = 0;
  private written = 0;
  private readonly at = [4, 4, 4, 2].map((n) => dyn(new THREE.InstancedBufferAttribute(new Float32Array(this.cap * n), n)));
  private readonly now = uniform(0);
  /** The camera's own speed: streaks are drawn against it. */
  readonly eyeVel = uniform(new THREE.Vector3());
  readonly pixel = uniform(0.0012);

  constructor() {
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    const [a, b, c, d] = this.at.map((x, i) => instancedBufferAttribute(x, i === 3 ? 'vec2' : 'vec4')) as unknown as THREE.Node<'vec4'>[];
    const age = this.now.sub(a.w), life = b.w.max(0.001), k = age.div(life), alive = step(0, age).mul(step(k, 1)), corner = positionGeometry.xy;
    const thin = varying(float(1));
    mat.vertexNode = Fn(() => {
      const decay = exp(d.y.mul(age).negate());
      const vp = cameraViewMatrix.mul(vec4(a.xyz.add(b.xyz.mul(float(1).sub(decay).div(d.y))), 1)).toVar();
      const half = cameraViewMatrix.mul(vec4(b.xyz.mul(decay).sub(this.eyeVel), 0)).xyz.mul(d.x).toVar(), len = length(half.xy).max(1e-4), dir = vec2(half.xy.div(len));
      // Thinner than a pixel is drawn a pixel wide and dimmer, so nothing crawls.
      const least = vp.z.negate().mul(this.pixel).max(1e-4), size = c.w.mul(select(d.x.greaterThan(0.0001), float(1).sub(k.mul(0.5)), float(0.8).add(k.mul(0.5)))), wide = size.max(least);
      thin.assign(size.div(wide).clamp(0, 1));
      vp.xyz.addAssign(half.mul(corner.x).mul(alive));
      vp.xy.addAssign(dir.mul(corner.x).add(vec2(dir.y.negate(), dir.x).mul(corner.y)).mul(wide).mul(alive));
      return cameraProjectionMatrix.mul(vp);
    })();
    const at = varying(corner), heat = varying(float(1).sub(k).clamp(0, 1)), col = varying(c.xyz), cooled = varying(step(0.0001, d.x));
    // Flakes tumble, so they glint; each has its own rate.
    const spin = varying(b.x.add(b.y).mul(0.37).add(age.mul(b.z.abs().fract().mul(40).add(14))).sin().mul(0.4).add(0.75));
    const burning = glowOf(heat.mul(0.62).add(0.42) as unknown as F).mul(smoothstep(0, 0.3, heat)).mul(spin);
    const tone = mix(vec3(1).mul(heat.mul(heat)), burning, cooled).mul(col);
    // Glows add to what's behind them; solid flakes stand in front of it, so red stays red against grey gas.
    const cover = mix(smoothstep(1, 0, length(at)).pow(2.2), smoothstep(1, 0.1, at.y.abs()).mul(smoothstep(1, 0.4, at.x.abs())), cooled).mul(thin).toVar();
    mat.fragmentNode = vec4(tone.mul(cover), cover.mul(cooled).mul(smoothstep(0, 0.35, heat)));
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = this.cap;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, col: RGB, gain: number, size: number, stretch = 0, drag = 0.1) {
    const i = this.head, [a, b, c, d] = this.at.map((t) => t.array);
    a.set([x, y, z, this.now.value], i * 4);
    b.set([vx, vy, vz, life], i * 4);
    c.set([col[0] * gain, col[1] * gain, col[2] * gain, size], i * 4);
    d.set([stretch, Math.max(0.01, drag)], i * 2);
    this.head = (i + 1) % this.cap;
    this.written++;
  }

  /** Mostly slow and small, a few fast and long: that spread is what makes it look like something broke. */
  burst(p: THREE.Vector3, n: number, speed: number, life: number, _col: RGB, o: { gain?: number; size?: number; stretch?: number; drag?: number; dir?: THREE.Vector3; cone?: number; vel?: THREE.Vector3; from?: number } = {}) {
    const { gain = 1, size = 0.06, stretch = 0.011, drag = 0.12, dir, cone = 1, vel, from = 0 } = o, g: RGB = [gain, gain, gain];
    for (let i = 0; i < n; i++) {
      v.randomDirection();
      if (dir) v.multiplyScalar(cone * Math.random() ** 0.6).add(dir).normalize();
      const r = Math.random(), s = speed * (0.12 + 0.95 * r * r), hot = 0.35 + Math.random() * 0.65;
      this.spawn(p.x + v.x * from, p.y + v.y * from, p.z + v.z * from, v.x * s + (vel?.x ?? 0), v.y * s + (vel?.y ?? 0), v.z * s + (vel?.z ?? 0), life * (0.3 + Math.random() * 1.1), g, hot, Math.min(size, 0.075) * (0.35 + Math.random() ** 3 * 1.5), stretch, drag);
    }
  }

  glow(p: THREE.Vector3, size: number, life: number, col: RGB, gain = 1, vel?: THREE.Vector3) { this.spawn(p.x, p.y, p.z, vel?.x ?? 0, vel?.y ?? 0, vel?.z ?? 0, life, col, gain, size, 0, 0.5); }

  shift(by: THREE.Vector3) {
    const p = this.at[0].array;
    for (let i = 0; i < p.length; i += 4) { p[i] += by.x; p[i + 1] += by.y; p[i + 2] += by.z; }
    this.written = this.cap;
  }

  update(now: number) {
    this.now.value = now;
    if (!this.written) return;
    upload(this.at, this.from, this.written, this.cap);
    this.from = this.head;
    this.written = 0;
  }
}

function upload(list: THREE.InstancedBufferAttribute[], from: number, written: number, cap: number) {
  const n = Math.min(written, cap), wraps = from + n > cap;
  for (const x of list) {
    x.clearUpdateRanges();
    const s = x.itemSize;
    if (n < cap) {
      x.addUpdateRange(from * s, (wraps ? cap - from : n) * s);
      if (wraps) x.addUpdateRange(0, (from + n - cap) * s);
    }
    x.needsUpdate = true;
  }
}

/** Torn scrap: a jagged, bent offcut of plate with stiffeners still on it, or a snapped strut. About 1 across. */
export function scrapGeometry(kind: number): THREE.BufferGeometry {
  let s = kind * 7919 + 17;
  const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647), pos: number[] = [], col: number[] = [], surf: number[] = [], uvs: number[] = [];
  const bend = 0.25 + rnd() * 0.6, twist = (rnd() - 0.5) * 1.4, bentAt = (x: number, y: number, z: number) => { const a = x * twist; return [x, y * Math.cos(a) - z * Math.sin(a) + bend * x * x * 0.7, z * Math.cos(a) + y * Math.sin(a)] as const; };
  const tri = (a: readonly number[], b: readonly number[], c: readonly number[], tone: number, layer: number) => {
    for (const p of [a, b, c]) { pos.push(...bentAt(p[0], p[1], p[2])); uvs.push(p[0] + kind * 3.1 + p[1], p[2] + kind * 1.7 + p[1]); col.push(tone, tone * 0.97, tone * 0.93); surf.push(0.7, 0.55, 0, layer); }
  };
  const quad = (a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], tone: number, layer: number) => { tri(a, b, c, tone, layer); tri(a, c, d, tone, layer); };
  const box = (x: number, y: number, z: number, w: number, h: number, l: number, tone: number, layer: number) => {
    const n = 4;
    for (let i = 0; i < n; i++) {
      const x0 = x - w + (2 * w * i) / n, x1 = x - w + (2 * w * (i + 1)) / n, k = (a: number, b: number, c: number) => [a, y + b * h, z + c * l];
      quad(k(x0, 1, -1), k(x0, 1, 1), k(x1, 1, 1), k(x1, 1, -1), tone, layer); quad(k(x0, -1, -1), k(x1, -1, -1), k(x1, -1, 1), k(x0, -1, 1), tone, layer);
      quad(k(x0, -1, 1), k(x1, -1, 1), k(x1, 1, 1), k(x0, 1, 1), tone, layer); quad(k(x0, -1, -1), k(x0, 1, -1), k(x1, 1, -1), k(x1, -1, -1), tone, layer);
      if (i === 0) quad(k(x0, -1, -1), k(x0, -1, 1), k(x0, 1, 1), k(x0, 1, -1), tone, layer);
      if (i === n - 1) quad(k(x1, -1, -1), k(x1, 1, -1), k(x1, 1, 1), k(x1, -1, 1), tone, layer);
    }
  };
  if (kind % 3 < 2) {
    const n = 13, ring = Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2, r = (0.55 + rnd() * 0.5) * (i % 3 === 0 ? 0.72 : 1); return [Math.cos(a) * r, 0, Math.sin(a) * r * (0.5 + 0.25 * (kind % 4))]; }), h = 0.022;
    // Rings of triangles rather than one fan, so the bend shows.
    const lift = (p: readonly number[], k: number, y: number) => [p[0] * k, y, p[2] * k];
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      for (const [k0, k1] of [[0, 0.5], [0.5, 1]]) {
        if (k0 === 0) { tri(lift(a, 0, h), lift(b, k1, h), lift(a, k1, h), 0.13, 2); tri(lift(a, 0, -h), lift(a, k1, -h), lift(b, k1, -h), 0.05, 1); }
        else { quad(lift(a, k0, h), lift(b, k0, h), lift(b, k1, h), lift(a, k1, h), 0.13, 2); quad(lift(a, k0, -h), lift(a, k1, -h), lift(b, k1, -h), lift(b, k0, -h), 0.05, 1); }
      }
      quad(lift(a, 1, h), lift(b, 1, h), lift(b, 1, -h), lift(a, 1, -h), 0.09, 1);
    }
    for (let i = 0; i < 2 + (kind % 2); i++) box((rnd() - 0.5) * 0.3, -0.07, -0.3 + i * 0.27, 0.3 + rnd() * 0.3, 0.05, 0.018, 0.06, 1);
  } else {
    box(0, 0, 0, 0.95, 0.06, 0.06, 0.06, 1); box(-0.1, 0.13, 0.05, 0.6, 0.03, 0.03, 0.07, 1);
    for (let i = 0; i < 4; i++) box(-0.6 + i * 0.36, 0.07, 0.02, 0.03, 0.1, 0.04, 0.05, 7);
    box(0.45, 0.05, -0.1, 0.22, 0.012, 0.2, 0.12, 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('surf', new THREE.Float32BufferAttribute(surf, 4));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

/** Solid pieces thrown by a blast: tumbling, lit by the star, glowing until they cool. Flight worked out on the GPU. */
export class Shards {
  readonly group = new THREE.Group();
  private readonly cap = 420;
  private readonly now = uniform(0);
  private readonly sets: { mesh: THREE.Mesh; until: number; at: THREE.InstancedBufferAttribute[]; head: number; from: number; written: number }[] = [];

  /** `make` gives a finished material; this moves it. */
  constructor(shapes: { geometry: THREE.BufferGeometry; make: () => THREE.MeshStandardNodeMaterial }[]) {
    for (const { geometry, make } of shapes) {
      const at = [4, 4, 4, 2].map((n) => dyn(new THREE.InstancedBufferAttribute(new Float32Array(this.cap * n), n))), m = make();
      const [a, b, c, d] = at.map((x, i) => instancedBufferAttribute(x, i === 3 ? 'vec2' : 'vec4')) as unknown as THREE.Node<'vec4'>[];
      const age = this.now.sub(a.w), k = age.div(b.w.max(0.001));
      const angle = age.mul(length(c.xyz)).add(d.y.mul(40)), axis = c.xyz.div(length(c.xyz).max(1e-3));
      const spin = (p: V3) => p.mul(angle.cos()).add(cross(axis, p).mul(angle.sin())).add(axis.mul(axis.dot(p)).mul(float(1).sub(angle.cos())));
      m.positionNode = Fn(() => {
        normalLocal.assign(spin(normalGeometry));
        // Shrinks away at the very end, long after anyone's looking.
        const size = c.w.mul(step(0, age)).mul(smoothstep(1, 0.85, k));
        return a.xyz.add(b.xyz.mul(age)).add(spin(positionGeometry).mul(size));
      })();
      const heat = varying(exp(age.mul(-0.9)).mul(d.x));
      const was = m.emissiveNode as V3 | null, hot = glowOf(heat as unknown as F).mul(0.8);
      m.emissiveNode = was ? was.add(hot) : hot;
      const g = new THREE.InstancedBufferGeometry();
      // The GPU takes eight vertex buffers and four are ours, so the shape's own go in one.
      const names = Object.keys(geometry.attributes), count = geometry.getAttribute('position').count, wide = names.reduce((s, n) => s + geometry.getAttribute(n).itemSize, 0), one = new THREE.InterleavedBuffer(new Float32Array(count * wide), wide);
      let off = 0;
      for (const n of names) {
        const x = geometry.getAttribute(n);
        for (let i = 0; i < count; i++) for (let j = 0; j < x.itemSize; j++) one.array[i * wide + off + j] = x.getComponent(i, j);
        g.setAttribute(n, new THREE.InterleavedBufferAttribute(one, x.itemSize, off));
        off += x.itemSize;
      }
      if (geometry.index) g.setIndex(geometry.index);
      g.instanceCount = this.cap;
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false; mesh.receiveShadow = true;
      this.group.add(mesh);
      this.sets.push({ mesh, until: 0, at, head: 0, from: 0, written: 0 });
    }
  }

  throw(set: number, p: THREE.Vector3, vel: THREE.Vector3, size: number, life: number, hot: number, spin: number) {
    const s = this.sets[set], i = s.head, [a, b, c, d] = s.at.map((x) => x.array);
    a.set([p.x, p.y, p.z, this.now.value], i * 4);
    b.set([vel.x, vel.y, vel.z, life], i * 4);
    v2.randomDirection().multiplyScalar(spin);
    c.set([v2.x, v2.y, v2.z, size], i * 4);
    d.set([hot, Math.random()], i * 2);
    s.head = (i + 1) % this.cap;
    s.until = Math.max(s.until, this.now.value + life);
    s.written++;
  }

  /** A spread of pieces: many small and quick, a few big and slow, the way real blasts share out their push. */
  burst(sets: number[], p: THREE.Vector3, n: number, o: { speed: number; size: number; life?: number; hot?: number; vel?: THREE.Vector3; from?: number; dir?: THREE.Vector3; cone?: number }) {
    const w = new THREE.Vector3(), at = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const r = Math.random() ** 3, size = o.size * (0.12 + r);
      w.randomDirection();
      if (o.dir) w.multiplyScalar(o.cone ?? 1).add(o.dir).normalize();
      at.copy(p).addScaledVector(w, (o.from ?? 0) * Math.random());
      w.multiplyScalar((o.speed * (0.25 + Math.random() * 0.75)) / (1 + r * 4)); if (o.vel) w.add(o.vel);
      this.throw(sets[Math.floor(Math.random() * sets.length)], at, w, size, (o.life ?? 9) * (0.6 + Math.random() * 0.5), (o.hot ?? 0) * (0.4 + Math.random() * 0.6), 2 + Math.random() * 9 / (0.4 + r * 3));
    }
  }

  shift(by: THREE.Vector3) { for (const s of this.sets) { const p = s.at[0].array; for (let i = 0; i < p.length; i += 4) { p[i] += by.x; p[i + 1] += by.y; p[i + 2] += by.z; } s.written = this.cap; } }

  update(now: number) {
    this.now.value = now;
    for (const s of this.sets) s.mesh.visible = now < s.until;
    for (const s of this.sets) if (s.written) { upload(s.at, s.from, s.written, this.cap); s.from = s.head; s.written = 0; }
  }
}

export interface Piece { geometry: THREE.BufferGeometry; at: THREE.Vector3; radius: number }

/** Turn a ship's skin into the skin of its broken pieces: ragged, burnt inside, edges cooling from orange to black. */
export function brokenMaterial(skin: THREE.MeshStandardNodeMaterial, noise: THREE.Storage3DTexture, scale: number, hot: F): THREE.MeshStandardNodeMaterial {
  const m = skin.clone() as THREE.MeshStandardNodeMaterial, rim = varying(attribute<'float'>('rim', 'float'));
  for (const k of ['colorNode', 'roughnessNode', 'metalnessNode', 'normalNode'] as const) m[k] = skin[k] as never;
  m.side = THREE.DoubleSide;
  const n = texture3D(noise, positionGeometry.div(scale * 1.6), 0), f = texture3D(noise, positionGeometry.div(scale * 0.37), 0), edge = rim.div(scale).sub(n.x.mul(0.34)).sub(f.y.mul(0.13)).add(0.1).toVar();
  m.opacityNode = step(0, edge);
  m.alphaTest = 0.5;
  const burnt = smoothstep(0.75, 0.05, edge).mul(0.9);
  m.colorNode = select(frontFacing, mix(skin.colorNode as unknown as V3, vec3(0.014, 0.012, 0.011), burnt), vec3(0.03, 0.028, 0.027).mul(f.y.add(0.4)));
  const near = smoothstep(0.34, 0, edge), inner = select(frontFacing, float(0), n.z.pow(6).mul(0.55));
  m.emissiveNode = glowOf(near.pow(1.3).mul(smoothstep(0.3, 0.75, n.y).mul(0.95)).add(inner).mul(hot).clamp(0, 1.2) as unknown as F).mul(0.75);
  return m;
}

interface Chunk { once: boolean; mesh: THREE.Mesh; vel: THREE.Vector3; axis: THREE.Vector3; rate: number; t: number; radius: number; smoke: number }

/** Big pieces of a broken ship. They keep the ship's own speed, add the push of the blast, and tumble on for good. */
export class Hulks {
  readonly group = new THREE.Group();
  private list: Chunk[] = [];
  private readonly cap = 130;
  /** Called for a piece that's still burning, to leave something behind it. */
  onSmoke: (p: THREE.Vector3, vel: THREE.Vector3, radius: number, heat: number) => void = () => {};

  add(pieces: Piece[], mat: THREE.Material, pos: THREE.Vector3, quat: THREE.Quaternion, vel: THREE.Vector3, push: number, scale = 1, keep = 1, /** Nobody else will use these pieces: free them when they're gone. */ once = false) {
    for (const p of pieces) {
      if (Math.random() > keep) continue;
      const mesh = new THREE.Mesh(p.geometry, mat), out = p.at.clone().multiplyScalar(scale).applyQuaternion(quat);
      mesh.scale.setScalar(scale);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.quaternion.copy(quat);
      // Spin about the piece's own middle, not the ship's.
      mesh.userData = { hot: 1, mid: p.at.clone().multiplyScalar(scale), centre: pos.clone().add(out), heat: 0, flash: 0, hurt: 0.8 };
      const dir = out.length() > 0.1 ? out.normalize() : new THREE.Vector3().randomDirection(), size = p.radius * scale;
      dir.addScaledVector(v.randomDirection(), 0.45).normalize();
      const c: Chunk = { once, mesh, vel: vel.clone().addScaledVector(dir, (push * (0.5 + Math.random() * 0.7)) / Math.sqrt(size)), axis: new THREE.Vector3().randomDirection(), rate: ((0.4 + Math.random() * 1.8) * push) / 14 / Math.sqrt(size), t: 0, radius: size, smoke: Math.random() < 0.6 ? 1.2 + Math.random() * 2.2 : 0 };
      this.group.add(mesh);
      this.list.push(c);
    }
    while (this.list.length > this.cap) this.drop(this.list.shift()!);
  }

  update(dt: number, eye: THREE.Vector3) {
    this.list = this.list.filter((c) => {
      c.t += dt;
      const at = c.mesh.userData.centre as THREE.Vector3;
      at.addScaledVector(c.vel, dt);
      c.mesh.quaternion.premultiply(q.setFromAxisAngle(c.axis, c.rate * dt));
      c.mesh.position.copy(at).sub(v.copy(c.mesh.userData.mid as THREE.Vector3).applyQuaternion(c.mesh.quaternion));
      c.mesh.userData.hot = Math.exp(-c.t * 0.42 / Math.sqrt(c.radius * 0.5));
      if (c.t < c.smoke && Math.random() < dt * 9) this.onSmoke(at, c.vel, c.radius, 1 - c.t / c.smoke);
      if (c.t > 50 || (c.t > 14 && c.radius / at.distanceTo(eye) < 0.004)) { this.drop(c); return false; }
      return true;
    });
  }

  shift(by: THREE.Vector3) { for (const c of this.list) (c.mesh.userData.centre as THREE.Vector3).add(by); }
  clear() { for (const c of this.list) this.drop(c); this.list = []; }
  private drop(c: Chunk) { retire(c.mesh); if (c.once) c.mesh.geometry.dispose(); }
}

const GRIT = 420, ROOM = 420, gp = new THREE.Vector3(), gq = new THREE.Quaternion(), gm = new THREE.Matrix4(), gs = new THREE.Vector3();
/**
 * Gravel. Fist- to table-sized stones hanging everywhere, too small to matter to a ship, but the only things close enough
 * to show how fast you're going and which way you're sliding. The same few hundred are used again ahead of you.
 */
export class Grit {
  readonly group = new THREE.Group();
  private readonly at: THREE.Vector3[] = [];
  private readonly sets: { mesh: THREE.InstancedMesh; spin: THREE.InstancedBufferAttribute; first: number; n: number }[] = [];
  private readonly size: number[] = [];

  constructor(material: THREE.Material) {
    const kinds = 4, each = GRIT / kinds;
    for (let i = 0; i < GRIT; i++) { this.at.push(new THREE.Vector3((Math.random() - 0.5) * ROOM, (Math.random() - 0.5) * ROOM, (Math.random() - 0.5) * ROOM)); this.size.push(0.05 + 0.6 * Math.random() ** 4); }
    for (let k = 0; k < kinds; k++) {
      const g = rockGeometry(k, 3), mesh = new THREE.InstancedMesh(g, material, each), first = k * each;
      const attr = (n: number, f: (i: number) => number[]) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(each * n), n); for (let i = 0; i < each; i++) a.array.set(f(first + i), i * n); return a; };
      const spin = attr(4, () => gq.random().toArray());
      g.setAttribute('size', attr(1, (i) => [this.size[i]])); g.setAttribute('seed', attr(1, () => [Math.random()])); g.setAttribute('spin', spin);
      mesh.frustumCulled = false; mesh.receiveShadow = true;
      this.group.add(mesh);
      this.sets.push({ mesh, spin, first, n: each });
    }
  }

  shift(by: THREE.Vector3) { for (const p of this.at) p.add(by); }

  /** `share` is how much of it is there: thick round rocks and wrecks, thin in the open, none at travel speed. */
  update(eye: THREE.Vector3, vel: THREE.Vector3, share: number) {
    this.group.visible = share > 0;
    if (!share) return;
    const half = ROOM / 2;
    // Centred ahead of you, where you'll see it.
    gs.copy(vel).multiplyScalar(0.9).clampLength(0, 90).add(eye);
    for (const { mesh, spin, first, n } of this.sets) {
      const count = Math.round(n * share);
      for (let i = 0; i < count; i++) {
        const p = this.at[first + i];
        for (const a of ['x', 'y', 'z'] as const) { const d = p[a] - gs[a]; if (Math.abs(d) > half) p[a] -= Math.round(d / ROOM) * ROOM; }
        // Grows in from nothing at the edge of the room, so none of it appears suddenly.
        const far = p.distanceTo(gs), near = p.distanceTo(eye), k = Math.min(1, Math.max(0, (half - far) / 60)) * Math.min(1, near / 5);
        mesh.setMatrixAt(i, gm.compose(p, gq.fromArray(spin.array, i * 4), gp.setScalar(this.size[first + i] * k)));
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
