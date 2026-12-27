import * as THREE from 'three/webgpu';
import { Fn, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cross, exp, float, instancedBufferAttribute, length, mix, normalize, positionGeometry, smoothstep, texture3D, time, varying, vec2, vec3, vec4 } from 'three/tsl';

const MAX = 90;

/** Exhaust: a hard bright root in the nozzle, a stream that widens and thins at once because nothing holds it in, and gas streaking down it. */
export class Plumes {
  readonly mesh: THREE.Mesh;
  private n = 0;
  private readonly a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
  private readonly b = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;

  constructor(noise: THREE.Storage3DTexture) {
    const g = new THREE.InstancedBufferGeometry(), pos: number[] = [], idx: number[] = [];
    // One strip along the exhaust and one round glare that faces you, for when you look straight up the pipe.
    for (const kind of [0, 1]) { const o = pos.length / 3; pos.push(0, -1, kind, 1, -1, kind, 1, 1, kind, 0, 1, kind); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.instanceCount = 0;
    const a = instancedBufferAttribute<'vec4'>(this.a, 'vec4'), b = instancedBufferAttribute<'vec4'>(this.b, 'vec4'), c = positionGeometry;
    const long = length(b.xyz), dir = b.xyz.div(long.max(1e-4)), eye = normalize(cameraPosition.sub(a.xyz)), side = normalize(cross(dir, eye).add(vec3(1e-4, 0, 0)));
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    m.vertexNode = Fn(() => {
      const strip = a.xyz.add(dir.mul(c.x.mul(long))).add(side.mul(c.y).mul(a.w).mul(2.6));
      const right = normalize(cross(vec3(0, 1, 0), eye)), up = cross(eye, right);
      const disc = a.xyz.add(eye.mul(a.w.mul(0.4))).add(right.mul(c.x.mul(2).sub(1)).add(up.mul(c.y)).mul(a.w).mul(1.7));
      return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(mix(strip, disc, c.z), 1)));
    })();
    const at = varying(c), power = varying(b.w), seed = varying(a.w.mul(71).add(dir.x)), along = varying(dir.dot(eye));
    const u = at.x, y = at.y.mul(2.6);
    const streak = texture3D(noise, vec3(u.mul(0.32).sub(time.mul(3.1)), at.y.mul(0.5).add(seed), seed.mul(0.7)), 0), fine = texture3D(noise, vec3(u.mul(0.9).sub(time.mul(5.3)), at.y.mul(1.4), seed), 0);
    const wide = u.mul(0.95).add(0.62), r = y.div(wide), body = exp(r.mul(r).mul(-2.6)).mul(float(1).sub(u).pow(2.4)).div(wide.mul(wide)).mul(streak.x.mul(0.9).add(fine.y.mul(0.5)).add(0.25));
    // Standing shocks where the stream squeezes and swells: a few bright beads near the nozzle.
    const beads = u.mul(34).cos().mul(0.5).add(0.5).pow(3).mul(exp(u.mul(-5))).mul(exp(y.mul(y).mul(-9))).mul(0.8);
    const root = exp(u.mul(-16)).mul(exp(y.mul(y).mul(-4)));
    const jet = vec3(1.0, 0.56, 0.3).mul(body.mul(0.42)).add(vec3(0.85, 0.86, 1).mul(beads.add(root.mul(1.4)))).mul(smoothstep(0.995, 0.8, along.abs()));
    const d = length(at.xy.mul(vec2(2, 1)).sub(vec2(1, 0))), glare = vec3(1, 0.72, 0.48).mul(smoothstep(1, 0, d).pow(3.2).mul(0.42)).add(vec3(1, 0.86, 0.7).mul(smoothstep(0.42, 0, d).pow(2)).mul(smoothstep(0.05, 0.7, along)).mul(1.5));
    m.colorNode = mix(jet, glare.mul(smoothstep(-0.25, 0.5, along)), at.z).mul(power);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  begin() { this.n = 0; }

  add(nozzle: THREE.Vector3, along: THREE.Vector3, long: number, radius: number, power: number) {
    if (this.n >= MAX || power < 0.01) return;
    this.a.array.set([nozzle.x, nozzle.y, nozzle.z, radius], this.n * 4);
    this.b.array.set([along.x * long, along.y * long, along.z * long, power], this.n * 4);
    this.n++;
  }

  end() {
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const x of [this.a, this.b]) { x.clearUpdateRanges(); x.addUpdateRange(0, this.n * 4); x.needsUpdate = true; }
  }
}
