import * as THREE from 'three/webgpu';
import { Fn, cameraProjectionMatrix, instancedBufferAttribute, length, modelViewMatrix, positionGeometry, smoothstep, uniform, varying, vec2, vec4 } from 'three/tsl';

const FAR = 3.2e6, COUNT = 15000;
/** The same plane the glow of the galaxy lies in; see `deep` in gas.ts. */
const POLE = new THREE.Vector3(0.36, 0.86, -0.36).normalize();
/** Star colours by temperature: crisp hot O/B blue-white, ivory, gold, and warm K/M amber. */
const TINT = [[0.52, 0.74, 1.08], [0.76, 0.88, 1.04], [1.0, 0.98, 0.94], [1.04, 0.86, 0.62], [1.05, 0.66, 0.4]];

/**
 * Stars as points of light: each covers a pixel or two whatever the screen, and brightness is what tells them apart.
 * Thousands of faint ones to every bright one, crowded towards the band of the galaxy.
 */
export class Stars {
  readonly mesh: THREE.Mesh;
  /** Height of one pixel at distance 1, halved. */
  readonly pixel = uniform(0.001);

  constructor() {
    const g = new THREE.InstancedBufferGeometry(), at = new Float32Array(COUNT * 4), tint = new Float32Array(COUNT * 4), d = new THREE.Vector3();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = COUNT;
    for (let i = 0; i < COUNT; i++) {
      d.randomDirection();
      if (i % 5 < 3) d.addScaledVector(POLE, -d.dot(POLE) * (0.74 + 0.2 * Math.random())).normalize();
      // Power-law luminosity: dense field of razor-fine faint stars with occasional luminous supergiants.
      const bright = 0.085 * (1 - Math.random() * 0.9988) ** -0.82, c = TINT[Math.min(4, Math.floor(Math.random() ** 1.05 * 5))];
      at.set([d.x, d.y, d.z, Math.min(2.7, 0.82 + Math.sqrt(bright) * 0.36)], i * 4);
      tint.set([c[0] * bright, c[1] * bright, c[2] * bright, 0], i * 4);
    }
    const a = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(at, 4), 'vec4'), t = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(tint, 4), 'vec4');
    // Behind everything, worlds included: drawn at no depth at all, and only as far as what's already there lets them through.
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneMinusDstAlphaFactor; m.blendDst = THREE.OneFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
    m.vertexNode = Fn(() => {
      const p = modelViewMatrix.mul(vec4(a.xyz.mul(FAR), 1)).toVar();
      p.xy.addAssign(positionGeometry.xy.mul(a.w).mul(this.pixel).mul(FAR * 2));
      const c = cameraProjectionMatrix.mul(p).toVar();
      c.z.assign(0);
      return c;
    })();
    const c = varying(positionGeometry.xy), r = length(vec2(c.x, c.y));
    // Diamond-sharp core with a delicate airy halo instead of blurry polka dots.
    const core = smoothstep(0.65, 0.02, r).pow(2.4), halo = smoothstep(1, 0.1, r).pow(3.5).mul(0.28);
    m.colorNode = varying(t.xyz).mul(core.add(halo));
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -9;
  }
}
