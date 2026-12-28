import * as THREE from 'three/webgpu';
import { cameraPosition, cameraProjectionMatrix, cameraViewMatrix, instancedBufferAttribute, positionGeometry, sampler, screenUV, texture, texture3D, uniform, varying, vec4, wgslFn } from 'three/tsl';
import type { Enemy } from '../sim/types';

const MAX = 128, v = new THREE.Vector3(), q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);

/**
 * What a hit leaves behind. The simulation knows the line a shell came in on, not where the skin of the ship is, so the
 * mark is worked out from the picture: every point near that line gets a hole, a molten lip and a burn, wherever the metal turns out to be.
 */
const scarCode = wgslFn(/* wgsl */`
fn scarAt(world: vec3f, uv: vec2f, depthTex: texture_depth_2d, n: texture_3d<f32>, ns: sampler, a: vec4f, q: vec4f, b: vec4f, eye: vec3f, fwd: vec4f) -> vec4f {
  let dim = vec2f(textureDimensions(depthTex)); let z = textureLoad(depthTex, vec2i(min(uv * dim, dim - 1.0)), 0);
  if (z <= 0.0) { discard; }
  let ray = normalize(world - eye); let far = 1.0e13; let deep = fwd.w * far / (z * (far - fwd.w) + fwd.w);
  let hit = eye + ray * (deep / max(0.05, dot(ray, fwd.xyz))) - a.xyz;
  let iq = vec4f(-q.xyz, q.w); let p = hit + 2.0 * cross(iq.xyz, cross(iq.xyz, hit) + iq.w * hit);
  let d = p.xy / a.w; let r0 = length(d);
  if (r0 > 1.0 || abs(p.z) > b.x) { discard; }
  let n1 = textureSampleLevel(n, ns, vec3f(d * 0.21, b.y), 0.0); let n2 = textureSampleLevel(n, ns, vec3f(d * 0.8, b.y * 1.3), 0.0); let dir = d / max(r0, 1.0e-3);
  let streak = textureSampleLevel(n, ns, vec3f(dir * 0.62, b.y * 0.7), 0.0).x;
  let r = r0 + (n1.x - 0.5) * 0.34 + (n2.x - 0.5) * 0.16;
  let hole = smoothstep(0.24, 0.13, r); let lip = exp(-pow((r - 0.24) / 0.085, 2.0)); let burn = smoothstep(0.85, 0.16, r0 + (0.55 - streak) * 0.75 + (n2.y - 0.5) * 0.2);
  let t = clamp(b.z * (lip * 0.95 + hole * 0.75 + smoothstep(0.62, 0.2, r) * 0.4 * n2.z), 0.0, 1.15);
  let glow = vec3f(5.5 * pow(t, 2.2), 3.1 * pow(t, 3.7), 1.7 * pow(t, 5.6));
  let keep = 1.0 - max(hole * 0.94, max(burn * 0.78, lip * 0.3)) * b.w;
  return vec4f(glow, keep);
}`);

interface Scar { pos: THREE.Vector3; quat: THREE.Quaternion; r: number; deep: number; seed: number; heat: number; cool: number; t: number; life: number; on: number }

export class Scars {
  private list: Scar[] = [];
  private readonly at = [0, 1, 2].map(() => new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute);
  private readonly fwd = uniform(new THREE.Vector4());
  private readonly scene = new THREE.Scene();
  private readonly mesh: THREE.Mesh;

  constructor(depth: THREE.DepthTexture, noise: THREE.Storage3DTexture) {
    const g = new THREE.InstancedBufferGeometry(), box = new THREE.BoxGeometry(2, 2, 2), m = new THREE.NodeMaterial(), n3 = texture3D(noise);
    g.setAttribute('position', box.getAttribute('position')); g.setIndex(box.index); g.instanceCount = 0;
    const [a, qq, b] = this.at.map((x) => instancedBufferAttribute<'vec4'>(x, 'vec4')), p = positionGeometry.mul(vec4(a.w, a.w, b.x, 0).xyz), world = a.xyz.add(p.add(qq.xyz.cross(qq.xyz.cross(p).add(p.mul(qq.w))).mul(2)));
    m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(world, 1)));
    m.fragmentNode = (scarCode as unknown as (o: object) => never)({ world: varying(world), uv: screenUV, depthTex: texture(depth), n: n3, ns: sampler(n3 as never), a: varying(a), q: varying(qq), b: varying(b), eye: cameraPosition, fwd: this.fwd });
    // Behind any smoke already drawn: its light is dimmed by what's in front, and it darkens only what shows through.
    m.transparent = true; m.depthTest = m.depthWrite = false; m.side = THREE.BackSide;
    m.blending = THREE.CustomBlending; m.blendSrc = THREE.DstAlphaFactor; m.blendDst = THREE.OneFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.SrcAlphaFactor;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  get count() { return this.list.length; }
  clear() { this.list = []; }
  shift(by: THREE.Vector3) { for (const s of this.list) if (!s.on) s.pos.add(by); }

  /** `dir` is the way back out along the shot. `on` is the ship it hit, if it moves. */
  add(pos: THREE.Vector3, dir: THREE.Vector3, r: number, deep: number, heat: number, cool: number, e: Enemy | null) {
    if (this.list.length >= MAX) this.list.shift();
    const s: Scar = { pos: pos.clone(), quat: new THREE.Quaternion().setFromUnitVectors(Z, dir), r, deep, seed: Math.random() * 7, heat, cool, t: 0, life: e ? 26 : 14, on: e?.id ?? 0 };
    if (e) { q.copy(e.quat).invert(); s.pos.sub(e.pos).applyQuaternion(q); s.quat.premultiply(q); }
    this.list.push(s);
  }

  update(dt: number, enemies: Enemy[], eye: THREE.Vector3) {
    if (this.list.length) this.list = this.list.filter((s) => (s.t += dt) < s.life && (!s.on || enemies.some((e) => e.id === s.on)));
    const [a, b, c] = this.at.map((x) => x.array as Float32Array);
    let n = 0;
    for (const s of this.list) {
      v.copy(s.pos); q.copy(s.quat);
      if (s.on) { const e = enemies.find((x) => x.id === s.on)!; v.applyQuaternion(e.quat).add(e.pos); q.premultiply(e.quat); }
      if (s.r / v.distanceTo(eye) < 0.0012) continue;
      const i = n++ * 4;
      a[i] = v.x; a[i + 1] = v.y; a[i + 2] = v.z; a[i + 3] = s.r; q.toArray(b, i);
      c[i] = s.deep; c[i + 1] = s.seed; c[i + 2] = s.heat * Math.exp(-s.t / s.cool); c[i + 3] = Math.min(1, (s.life - s.t) / 3);
    }
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = n;
    this.mesh.visible = n > 0;
    if (n) for (const x of this.at) { x.clearUpdateRanges(); x.addUpdateRange(0, n * 4); x.needsUpdate = true; }
  }

  get visible() { return this.mesh.visible; }
  /** Into whatever target is set. */
  render(r: THREE.WebGPURenderer, cam: THREE.PerspectiveCamera) {
    const e = cam.matrixWorld.elements;
    this.fwd.value.set(-e[8], -e[9], -e[10], cam.near);
    r.render(this.scene, cam);
  }
}
