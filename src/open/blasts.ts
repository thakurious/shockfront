import * as THREE from 'three/webgpu';
import type { Scars } from './scars';
import { cameraPosition, cameraProjectionMatrix, cameraViewMatrix, instancedBufferAttribute, positionGeometry, sampler, screenUV, texture, texture3D, uniform, uv, varying, vec4, wgslFn } from 'three/tsl';

const MAX = 72, KINDS = 4, FRAMES = 40;
/** Which solved burst to play. `ball` is a fuel fire, `jet` throws burning pieces out through itself, `puff` is mostly smoke. */
export type Burst = 'ball' | 'ball2' | 'jet' | 'puff';
const INDEX: Record<Burst, number> = { ball: 0, jet: 1, ball2: 2, puff: 3 };

/**
 * One explosion: a real fluid simulation (assets/sim/burst.py) played back as a cloud of temperature and soot, and
 * lit here. Hot gas shines by its temperature, soot hides what's behind it and takes the star's light on one side.
 */
const marchCode = wgslFn(/* wgsl */`
fn marchBlast(world: vec3f, uv: vec2f, depthTex: texture_depth_2d, vol: texture_3d<f32>, vs: sampler, n: texture_3d<f32>, ns: sampler,
  a: vec4f, q: vec4f, b: vec4f, c: vec4f, eye: vec3f, fwd: vec4f, sun: vec4f, sunCol: vec4f, amb: vec4f) -> vec4f {
  let dir = normalize(world - eye); let R = a.w; let iq = vec4f(-q.xyz, q.w);
  let ro = turnBy(iq, eye - a.xyz) / R; let rd = turnBy(iq, dir); let sl = turnBy(iq, sun.xyz);
  let bq = dot(ro, rd); let cq = dot(ro, ro) - 1.0; let h = bq * bq - cq;
  if (h <= 0.0) { discard; }
  let s = sqrt(h); let dim = vec2f(textureDimensions(depthTex));
  let z = textureLoad(depthTex, vec2i(min(uv * dim, dim - 1.0)), 0); let far = 1.0e13;
  let hit = fwd.w * far / (z * (far - fwd.w) + fwd.w) / max(0.05, dot(dir, fwd.xyz)) / R;
  let t0 = max(-bq - s, 0.0); let t1 = min(-bq + s, hit);
  if (t1 <= t0) { discard; }
  // Small or distant ones need fewer steps to look the same.
  let steps = clamp(ceil(44.0 * sunCol.w * min(1.0, 0.36 + R / max(length(eye - a.xyz), 1.0) * 1.1)), 9.0, 44.0); let ds = (t1 - t0) / steps;
  let px = uv * dim; let ign = fract(52.9829189 * fract(dot(floor(px) + sun.w * 5.588238, vec2f(0.06711056, 0.00583715))));
  var L = vec3f(0.0); var T = 1.0; var t = t0 + ds * ign;
  for (var i = 0; i < i32(steps); i++) {
    let p = ro + rd * t; t += ds;
    if (dot(p, p) > 0.97) { continue; }
    // Most of the sphere is empty most of the time: one cheap look before the dear ones.
    let peek = burstOne(vol, vs, p, b.x, b.z); if (peek.x + peek.y < 0.004) { continue; }
    let w1 = textureSampleLevel(n, ns, p * 0.62 + b.y, 0.0).rgb - 0.5;
    let w2 = textureSampleLevel(n, ns, p * 2.1 + b.y * 1.7, 0.0);
    let at = p + (w1 * 0.13 + (w2.rgb - 0.5) * 0.045) * c.z;
    let g = burstAt(vol, vs, at, b.x, b.z);
    // Eat into the thin edges: the simulation's billows, carried on to sizes it couldn't afford.
    let bite = clamp((1.0 - w2.g) * 0.9 + (1.0 - w2.r) * 0.45 - 0.42, 0.0, 1.0) * c.z;
    let soot = max(0.0, g.y - bite * (0.22 + g.y * 0.34)) * c.x; // Creases between billows have already cooled: soot-dark lanes with the fire showing through behind them.
    let crease = mix(1.0, clamp(0.3 + 1.25 * w2.r + 0.5 * (w2.b - 0.5), 0.25, 1.25), clamp(b.x * 0.055, 0.0, 1.0) * c.z); let hot = g.x * crease * (1.0 - bite * 0.3);
    let k = (soot * (17.0 + b.x * 0.45) + max(hot - 0.12, 0.0) * 9.0 * b.w) * c.y;
    if (k < 0.02) { continue; }
    let s1 = burstOne(vol, vs, at + sl * 0.11, b.x, b.z).y; let s2 = burstOne(vol, vs, at + sl * 0.34, b.x, b.z).y;
    let lit = exp(-(s1 * 0.16 + s2 * 0.36) * 9.0 * c.x * c.y);
    let x = min(hot, 0.86 + 0.2 * smoothstep(0.9, 2.0, hot) + (w2.r - 0.5) * 0.5) * (0.35 + 0.65 * b.w);
    let glow = vec3f(2.9 * pow(x, 2.7), 0.96 * pow(x, 4.5), 0.25 * pow(x, 6.6)) * b.w * smoothstep(0.16, 0.42, x);
    let mu = dot(rd, sl); let albedo = mix(vec3f(0.05, 0.047, 0.046), vec3f(0.26, 0.245, 0.23), c.w);
    let e = glow + albedo * (sunCol.rgb * lit * (0.55 + 0.5 * mu * mu + 0.9 * pow(max(mu, 0.0), 8.0)) + amb.rgb);
    let o = 1.0 - exp(-k * ds); L += T * o * e; T *= 1.0 - o;
    if (T < 0.015) { T = 0.0; break; }
  }
  return vec4f(L, T);
}
fn turnBy(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
fn burstOne(vol: texture_3d<f32>, s: sampler, p: vec3f, f: f32, kind: f32) -> vec2f {
  let i = i32(min(f, ${FRAMES - 1}.0)); let u = clamp(p * 0.5 + 0.5, vec3f(0.01), vec3f(0.99));
  let at = (vec3f(f32(i % 4), f32(i / 4 % 2), f32(i / 8)) + u) / vec3f(4.0, 2.0, 5.0);
  let v = textureSampleLevel(vol, s, vec3f(at.xy, (at.z + round(kind)) / ${KINDS}.0), 0.0).rg; return v * v * vec2f(2.4, 4.0);
}
fn burstAt(vol: texture_3d<f32>, s: sampler, p: vec3f, f: f32, kind: f32) -> vec2f {
  return mix(burstOne(vol, s, p, floor(f), kind), burstOne(vol, s, p, floor(f) + 1.0, kind), fract(f));
}`);

/** Back to full size through a soft four-by-four tap, which is exactly wide enough to hide the grain of the steps. Never across an edge. */
const spreadCode = wgslFn(/* wgsl */`
fn spreadBlast(uv: vec2f, low: texture_2d<f32>, depthTex: texture_depth_2d) -> vec4f {
  let fd = vec2f(textureDimensions(depthTex)); let gd = vec2f(textureDimensions(low));
  let g = uv * gd - 0.5; let i = floor(g); let f = g - i;
  let mid = textureLoad(low, vec2i(clamp(i + round(f), vec2f(0.0), gd - 1.0)), 0);
  let z = log2(textureLoad(depthTex, vec2i(uv * fd), 0) + 1.0e-7);
  var sum = vec4f(0.0); var tot = 0.0;
  for (var y = -1; y <= 2; y++) { for (var x = -1; x <= 2; x++) {
    let o = vec2f(f32(x), f32(y)); let q = clamp(i + o, vec2f(0.0), gd - 1.0); let c = textureLoad(low, vec2i(q), 0);
    if (c.a > 0.999 && mid.a > 0.999) { tot += 0.001; sum += vec4f(0.0, 0.0, 0.0, 0.001); continue; }
    let off = z - log2(textureLoad(depthTex, vec2i((q + 0.5) / gd * fd), 0) + 1.0e-7); let k = 1.0 - abs(o - f) * 0.5;
    let w = max(k.x, 0.0) * max(k.y, 0.0) / (0.05 + off * off); sum += c * w; tot += w;
  } }
  return sum / max(tot, 1.0e-6);
}`);

interface Item { pos: THREE.Vector3; vel: THREE.Vector3; quat: THREE.Quaternion; radius: number; t: number; wait: number; dur: number; after: number; seed: number; kind: number; hot: number; soot: number; pale: number; drag: number; far: number }
export interface BlastOptions { kind?: Burst; radius: number; /** Seconds the fire takes; big ones burn slowly. */ dur: number; /** Seconds the smoke hangs on afterwards. */ after?: number; vel?: THREE.Vector3; drag?: number; hot?: number; soot?: number; /** 0 is soot, 1 is rock dust. */ pale?: number; wait?: number; /** Turn the burst so it mostly goes this way. */ dir?: THREE.Vector3; skip?: number }

const vv = new THREE.Vector3(), qq = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);

export class Blasts {
  private items: Item[] = [];
  private readonly at = [4, 4, 4, 4].map((n) => new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute);
  private readonly low = new THREE.RenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly full = new THREE.RenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  private spread!: THREE.QuadMesh;
  private mesh!: THREE.Mesh;
  private readonly scene = new THREE.Scene();
  private over!: THREE.QuadMesh;
  readonly sun = uniform(new THREE.Vector4());
  readonly sunCol = uniform(new THREE.Vector4());
  readonly amb = uniform(new THREE.Vector4());
  private readonly fwd = uniform(new THREE.Vector4());
  private frame = 0;
  scale = 0.5;

  async init(depth: THREE.DepthTexture, noise: THREE.Storage3DTexture) {
    const raw = (await fetch('fx/burst.bin')).body!.pipeThrough(new DecompressionStream('gzip')), data = new Uint8Array(await new Response(raw).arrayBuffer());
    const vol = new THREE.Data3DTexture(data, 256, 128, 320 * KINDS);
    vol.format = THREE.RGFormat; vol.minFilter = vol.magFilter = THREE.LinearFilter; vol.unpackAlignment = 1; vol.needsUpdate = true;

    const g = new THREE.InstancedBufferGeometry(), box = new THREE.IcosahedronGeometry(1.13, 1);
    g.setAttribute('position', box.getAttribute('position'));
    g.instanceCount = 0;
    const [a, q, b, c] = this.at.map((x) => instancedBufferAttribute<'vec4'>(x, 'vec4'));
    const m = new THREE.NodeMaterial(), world = a.xyz.add(positionGeometry.mul(a.w));
    m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(world, 1)));
    const v3 = texture3D(vol), n3 = texture3D(noise), call = (f: unknown, x: object) => (f as (y: object) => unknown)(x);
    m.fragmentNode = call(marchCode, { world: varying(world), uv: screenUV, depthTex: texture(depth), vol: v3, vs: sampler(v3 as never), n: n3, ns: sampler(n3 as never), a: varying(a), q: varying(q), b: varying(b), c: varying(c), eye: cameraPosition, fwd: this.fwd, sun: this.sun, sunCol: this.sunCol, amb: this.amb }) as never;
    // Each one covers what's behind it: colour adds, clearness multiplies.
    m.transparent = true; m.depthTest = m.depthWrite = false; m.side = THREE.BackSide;
    m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.SrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.SrcAlphaFactor;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    const s = new THREE.NodeMaterial(), o = new THREE.NodeMaterial();
    s.fragmentNode = call(spreadCode, { uv: uv(), low: texture(this.low.texture), depthTex: texture(depth) }) as never;
    s.depthTest = s.depthWrite = false;
    this.spread = new THREE.QuadMesh(s);
    o.fragmentNode = texture(this.full.texture);
    o.transparent = true; o.depthTest = o.depthWrite = false;
    o.blending = THREE.CustomBlending; o.blendSrc = THREE.OneFactor; o.blendDst = THREE.SrcAlphaFactor; o.blendSrcAlpha = THREE.ZeroFactor; o.blendDstAlpha = THREE.OneFactor;
    this.over = new THREE.QuadMesh(o);
  }

  resize(w: number, h: number) { this.low.setSize(Math.max(8, Math.round(w * this.scale)), Math.max(8, Math.round(h * this.scale))); this.full.setSize(w, h); }

  add(pos: THREE.Vector3, o: BlastOptions) {
    const quat = new THREE.Quaternion().random();
    if (o.dir) quat.setFromUnitVectors(Z, vv.copy(o.dir).normalize()).multiply(qq.setFromAxisAngle(Z, Math.random() * 6.28));
    if (this.items.length >= MAX) this.items.splice(this.items.reduce((k, x, i, l) => (x.radius < l[k].radius ? i : k), 0), 1);
    this.items.push({ pos: pos.clone(), vel: o.vel?.clone() ?? new THREE.Vector3(), quat, radius: o.radius, t: -(o.wait ?? 0) + (o.skip ?? 0) * o.dur, wait: 0, dur: o.dur, after: o.after ?? o.dur, seed: Math.random() * 7, kind: INDEX[o.kind ?? (Math.random() < 0.5 ? 'ball' : 'ball2')], hot: o.hot ?? 1, soot: o.soot ?? 1, pale: o.pale ?? 0, drag: o.drag ?? 0.35, far: 0 });
  }

  shift(by: THREE.Vector3) { for (const i of this.items) i.pos.add(by); }
  clear() { this.items = []; }
  get count() { return this.items.length; }

  update(dt: number, eye: THREE.Vector3) {
    // How many times over the picture is covered in fire and smoke. Past twice, each cloud gets fewer steps to share out the cost,
    // and smoke you're sitting inside clears sooner.
    let cover = 0;
    for (const i of this.items) if (i.t >= 0) cover += Math.min(1, (i.radius * i.radius * 1.7) / Math.max(1, i.far));
    this.sunCol.value.w = Math.min(1, Math.max(0.3, 2.1 / Math.max(0.01, cover)));
    for (const i of this.items) {
      i.t += dt * (cover > 3 && i.t > i.dur && i.far < i.radius * i.radius * 4 ? 2.5 : 1);
      if (i.t < 0) { i.pos.addScaledVector(i.vel, dt); continue; }
      i.pos.addScaledVector(i.vel, dt);
      i.vel.multiplyScalar(Math.exp(-i.drag * dt));
      i.far = i.pos.distanceToSquared(eye);
    }
    this.items = this.items.filter((i) => i.t < i.dur + i.after);
    const list = this.items.filter((i) => i.t >= 0).sort((x, y) => y.far - x.far), [a, q, b, c] = this.at.map((x) => x.array as Float32Array);
    list.forEach((i, n) => {
      // The simulated moments are packed close together at the start, where everything happens.
      const k = Math.min(1, i.t / i.dur), f = k ** (1 / 1.7) * (FRAMES - 1.001), late = Math.max(0, i.t - i.dur) / i.after;
      // Left alone it keeps spreading, and thins as it does.
      const grow = 1 + late * 0.45, thin = (1 - late) ** 1.1 / grow;
      a.set([i.pos.x, i.pos.y, i.pos.z, i.radius * grow], n * 4);
      i.quat.toArray(q, n * 4);
      b.set([f, i.seed + i.t * 0.012, i.kind, i.hot], n * 4);
      c.set([i.soot, thin, 1, i.pale], n * 4);
    });
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = list.length;
    this.mesh.visible = list.length > 0;
    if (list.length) for (const x of this.at) { x.clearUpdateRanges(); x.addUpdateRange(0, list.length * 4); x.needsUpdate = true; }
  }

  /** Draws over whatever is in `target`, whose depth the clouds are cut by. */
  render(r: THREE.WebGPURenderer, cam: THREE.PerspectiveCamera, target: THREE.RenderTarget, scars: Scars) {
    if (!this.mesh.visible && !scars.visible) return;
    this.frame = (this.frame + 1) % 64;
    this.sun.value.w = this.frame;
    const e = cam.matrixWorld.elements, clear = r.getClearColor(new THREE.Color() as never), alpha = r.getClearAlpha();
    this.fwd.value.set(-e[8], -e[9], -e[10], cam.near);
    r.setClearColor(0x000000, 1);
    r.autoClear = true;
    if (this.mesh.visible) {
      r.setRenderTarget(this.low);
      r.render(this.scene, cam);
      r.setRenderTarget(this.full);
      this.spread.render(r);
    } else { r.setRenderTarget(this.full); r.clear(); }
    r.autoClear = false;
    if (scars.visible) scars.render(r, cam);
    r.setClearColor(clear as never, alpha);
    r.setRenderTarget(target);
    r.autoClear = false;
    this.over.render(r);
  }
}
