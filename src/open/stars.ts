import * as THREE from 'three/webgpu';
import { Fn, cameraProjectionMatrix, instancedBufferAttribute, length, modelViewMatrix, positionGeometry, smoothstep, uniform, varying, vec2, vec4 } from 'three/tsl';

const FAR = 3.2e6, COUNT = 11000;
/** The same plane the glow of the galaxy lies in; see `deep` in gas.ts. */
const POLE = new THREE.Vector3(0.36, 0.86, -0.36).normalize();
/** Star colours by temperature: a few hot blue ones, mostly white and yellow, some orange. */
const TINT = [[0.62, 0.74, 1], [0.8, 0.88, 1], [1, 0.97, 0.92], [1, 0.87, 0.68], [1, 0.7, 0.45]];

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
      if (i % 5 < 3) d.addScaledVector(POLE, -d.dot(POLE) * (0.72 + 0.2 * Math.random())).normalize();
      // How many stars you see goes up about four times for each step fainter.
      const bright = 0.05 * (1 - Math.random() * 0.9985) ** -0.8, c = TINT[Math.min(4, Math.floor(Math.random() ** 1.1 * 5))];
      at.set([d.x, d.y, d.z, Math.min(3.4, 1.15 + bright * 0.42)], i * 4);
      tint.set([c[0] * bright, c[1] * bright, c[2] * bright, 0], i * 4);
    }
    const a = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(at, 4), 'vec4'), t = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(tint, 4), 'vec4');
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    m.vertexNode = Fn(() => {
      const p = modelViewMatrix.mul(vec4(a.xyz.mul(FAR), 1)).toVar();
      p.xy.addAssign(positionGeometry.xy.mul(a.w).mul(this.pixel).mul(FAR * 2));
      return cameraProjectionMatrix.mul(p);
    })();
    const c = varying(positionGeometry.xy), r = length(vec2(c.x, c.y));
    m.colorNode = varying(t.xyz).mul(smoothstep(1, 0.1, r));
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -9;
  }
}
