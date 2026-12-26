import * as THREE from 'three/webgpu';
import {
  Fn, asin, atan, clamp, cos, dot, exp, float, mix, mx_fractal_noise_float, mx_noise_float, normalize,
  positionLocal, pow, sin, smoothstep, texture, uv, vec2, vec3,
} from 'three/tsl';
import { STAR_DIR } from './palette';

const PI = Math.PI;

/** The nebula and the exploding star, as a function of direction. Costly, so it's drawn once into a texture. */
const nebula = Fn(() => {
  const u = uv();
  const lon = u.x.sub(0.5).mul(2 * PI), lat = u.y.sub(0.5).mul(PI);
  const d = vec3(cos(lat).mul(cos(lon)), sin(lat), cos(lat).mul(sin(lon))).toVar();
  const star = normalize(vec3(...STAR_DIR));

  const warp = vec3(mx_fractal_noise_float(d.mul(1.7), 4), mx_fractal_noise_float(d.mul(1.7).add(7), 4), mx_fractal_noise_float(d.mul(1.7).add(19), 4));
  const q = d.add(warp.mul(0.45)).toVar();
  const cloud = smoothstep(-0.15, 0.75, mx_fractal_noise_float(q.mul(2.1), 6));
  // Ridged noise gives thin filaments, like the Veil nebula.
  const ridge = pow(clamp(float(1).sub(mx_fractal_noise_float(q.mul(3.2).add(3), 6).abs().mul(2.6)), 0, 1), 5);
  const dust = smoothstep(0.0, 0.7, mx_fractal_noise_float(q.mul(2.6).add(31), 5));

  const facing = dot(d, star), near = smoothstep(-0.6, 0.95, facing);
  const col = vec3(0.004, 0.007, 0.013).toVar();
  col.addAssign(vec3(0.01, 0.055, 0.075).mul(cloud).mul(0.75));
  col.addAssign(vec3(0.03, 0.17, 0.19).mul(ridge).mul(cloud.add(0.15)).mul(0.6));
  col.addAssign(vec3(0.42, 0.1, 0.045).mul(ridge.add(cloud.mul(0.35))).mul(pow(near, 2.2)));
  // Kept dark on purpose: ships and shots have to win against the sky.
  col.mulAssign(float(1).sub(dust.mul(0.75)).mul(0.52));

  // The blast: a ragged glowing shell around a white-hot core, with streaks thrown outwards.
  const ang = facing.clamp(-1, 1).acos().toVar();
  const side = normalize(d.sub(star.mul(facing)));
  const rays = mx_fractal_noise_float(side.mul(5.5), 4), fine = mx_fractal_noise_float(d.mul(13), 5);
  const shellR = float(0.47).add(rays.mul(0.075)).add(fine.mul(0.03));
  const shell = exp(ang.sub(shellR).div(0.035).pow(2).negate());
  const inner = smoothstep(shellR, 0.05, ang);
  col.addAssign(vec3(1.5, 0.4, 0.14).mul(shell).mul(fine.mul(0.9).add(0.75).max(0.1)));
  col.addAssign(mix(vec3(0.65, 0.13, 0.05), vec3(1.4, 0.75, 0.4), inner).mul(inner).mul(pow(clamp(fine.mul(1.1).add(0.55), 0, 1.4), 1.6)).mul(0.55));
  const streak = smoothstep(0.05, 0.75, mx_noise_float(side.mul(17))).mul(exp(ang.mul(-4.5)));
  col.addAssign(vec3(1.7, 0.75, 0.36).mul(streak).mul(0.8));
  col.addAssign(vec3(1, 0.74, 0.5).mul(exp(ang.mul(-15)).mul(5)));
  col.addAssign(vec3(1, 0.9, 0.8).mul(smoothstep(0.045, 0.02, ang)).mul(14));
  return col;
});

export async function makeSky(renderer: THREE.WebGPURenderer): Promise<{ sky: THREE.Group; environment: THREE.Texture }> {
  const target = new THREE.RenderTarget(4096, 2048, { type: THREE.HalfFloatType, depthBuffer: false });
  target.texture.wrapS = THREE.RepeatWrapping;
  const bake = new THREE.NodeMaterial();
  bake.fragmentNode = nebula();
  const quad = new THREE.QuadMesh(bake);
  renderer.setRenderTarget(target);
  quad.render(renderer);
  renderer.setRenderTarget(null);

  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  const d = normalize(positionLocal);
  mat.colorNode = texture(target.texture, vec2(atan(d.z, d.x).div(2 * PI).add(0.5), asin(clamp(d.y, -1, 1)).div(PI).add(0.5))).level(float(0));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 96, 64), mat);
  dome.renderOrder = -10;
  dome.frustumCulled = false;

  const pm = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(dome);
  const environment = pm.fromScene(envScene, 0.02, 1, 4000).texture;

  const sky = new THREE.Group();
  sky.add(dome, makeStars());
  return { sky, environment };
}

function makeStars(): THREE.Object3D {
  const n = 2600, mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicNodeMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }), n);
  const o = new THREE.Object3D(), c = new THREE.Color();
  const r = uv().sub(0.5).length().mul(2);
  (mesh.material as THREE.MeshBasicNodeMaterial).opacityNode = smoothstep(1, 0, r).pow(2);
  for (let i = 0; i < n; i++) {
    o.position.randomDirection().multiplyScalar(1400);
    o.lookAt(0, 0, 0);
    const mag = Math.random() ** 7;
    o.scale.setScalar(2.4 + mag * 9);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    c.setHSL(Math.random() < 0.6 ? 0.58 : 0.07, 0.5, 0.75).multiplyScalar(0.35 + mag * 3.5);
    mesh.setColorAt(i, c);
  }
  mesh.frustumCulled = false;
  mesh.renderOrder = -9;
  return mesh;
}
