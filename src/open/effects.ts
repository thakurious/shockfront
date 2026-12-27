import * as THREE from 'three/webgpu';
import { Fn, dot, exp, float, length, normalGeometry, normalLocal, normalize, positionGeometry, positionViewDirection, normalView, smoothstep, texture3D, time, uniform, vec3 } from 'three/tsl';
import { glowOf } from './debris';

/** What a shield does when something hits it: a patch of gas flashes to plasma where the blow landed and runs away round the hull. */
export function shieldSkin(noise: THREE.Storage3DTexture) {
  const hit = uniform(new THREE.Vector3(0, 0, 1)), age = uniform(9), sheath = uniform(0), wind = uniform(new THREE.Vector3(0, 0, 1));
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), n = normalize(normalGeometry);
  m.colorNode = Fn(() => {
    const off = float(1).sub(dot(n, hit)).toVar(), front = age.mul(5.5);
    const a = texture3D(noise, n.mul(0.62).add(time.mul(0.07)), 0), b = texture3D(noise, n.mul(1.9).sub(time.mul(0.11)), 0);
    const veins = a.z.mul(0.5).add(b.z.mul(0.55)).pow(7);
    const patch = exp(off.mul(-5.5)).mul(exp(age.mul(-9))).mul(1.6), ring = exp(off.sub(front).abs().mul(-7)).mul(exp(age.mul(-6.5))).mul(exp(off.mul(-1.3)));
    const rim = float(1).sub(normalize(normalView).dot(positionViewDirection).abs());
    const plasma = vec3(0.62, 0.78, 1.15).mul(patch.add(ring.mul(0.9)).mul(veins.mul(3.4).add(0.05)));
    // Close to the front the same thing happens all the time, on the side that faces it.
    const side = smoothstep(-0.1, 0.9, dot(n, wind)), flow = texture3D(noise, n.mul(0.8).add(wind.mul(time.mul(-0.9))), 0);
    const burn = vec3(2.2, 0.62, 0.13).mul(side.pow(1.5)).mul(flow.z.pow(2).mul(0.5).add(0.5)).mul(rim.pow(3)).mul(1.1).mul(sheath);
    return plasma.add(burn).mul(smoothstep(1, 0.75, rim));
  })();
  return { material: m, hit, age, sheath, wind };
}

/** An armed mine: something too heavy for its size. Black in the middle, with a flat wheel of dust heated white as it falls in. */
export function mineBody(noise: THREE.Storage3DTexture) {
  const hole = new THREE.MeshBasicNodeMaterial(), rim = float(1).sub(normalize(normalLocal).dot(vec3(0, 0, 1)).abs());
  const edge = float(1).sub(normalize(normalView).dot(positionViewDirection).abs());
  hole.colorNode = vec3(2.6, 1.7, 1).mul(smoothstep(0.8, 0.97, edge)).add(rim.mul(0));
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  m.colorNode = Fn(() => {
    const p = positionGeometry, r = length(p.xy), a = float(26).div(r.pow(1.5)).mul(time.mul(0.62)), c = a.cos(), s = a.sin();
    const q = vec3(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)), 0);
    const g = texture3D(noise, q.mul(0.07).add(vec3(0, 0, r.mul(0.09))), 0), f = texture3D(noise, vec3(r.mul(0.33), q.x.mul(0.05), q.y.mul(0.05)), 0);
    const heat = float(2.9).div(r).pow(0.75), body = smoothstep(2.3, 2.9, r).mul(smoothstep(10.5, 4, r)).mul(g.x.mul(0.8).add(f.z.mul(0.7)).sub(0.25).max(0));
    return glowOf(heat.mul(0.95) as never).mul(body).mul(0.6);
  })();
  return { hole: new THREE.Mesh(new THREE.IcosahedronGeometry(2.1, 5), hole), disc: new THREE.Mesh(new THREE.RingGeometry(2.2, 10.6, 96, 6), m) };
}
