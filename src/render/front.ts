import * as THREE from 'three/webgpu';
import { Fn, cameraPosition, float, mix, mx_fractal_noise_float, normalWorld, normalize, positionLocal, positionWorld, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { World } from '../sim/world';

/** Radius of the shell's curve. Far off it reads as the edge of a ball; close up it is a wall across the sky. */
const R = 2400;

/** Soot and filaments, drawn once. Tiles, so it can repeat for ever. */
function bakeFire(renderer: THREE.WebGPURenderer): THREE.Texture {
  const target = new THREE.RenderTarget(1024, 1024, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  target.texture.wrapS = target.texture.wrapT = THREE.RepeatWrapping;
  const mat = new THREE.NodeMaterial();
  const layers = (x: THREE.Node<'vec2'>) => {
    const p = vec3(x.mul(4), 0).toVar();
    const warp = vec3(mx_fractal_noise_float(p.mul(0.8), 3), mx_fractal_noise_float(p.mul(0.8).add(9), 3), 0);
    const q = p.add(warp.mul(0.38)).toVar();
    const cloud = mx_fractal_noise_float(q, 6).mul(0.6).add(0.5);
    const vein = float(1).sub(mx_fractal_noise_float(q.mul(1.2).add(4), 5).abs().mul(3.4)).clamp(0, 1).pow(5);
    return vec3(cloud, vein, 0);
  };
  mat.fragmentNode = Fn(() => {
    // Cross-faded with itself one tile over near two edges, so the texture repeats without a seam.
    const u = uv(), k = smoothstep(0.7, 1, u);
    const top = mix(layers(u), layers(u.sub(vec2(1, 0))), k.x), low = mix(layers(u.sub(vec2(0, 1))), layers(u.sub(vec2(1, 1))), k.x);
    return vec4(mix(top, low, k.y), 1);
  })();
  const quad = new THREE.QuadMesh(mat);
  renderer.setRenderTarget(target);
  quad.render(renderer);
  renderer.setRenderTarget(null);
  return target.texture;
}

/** The shockfront: the only spectacle in the game, and exactly where the simulation says it is. */
export class Front {
  readonly mesh: THREE.Mesh;
  private readonly t = uniform(0);
  private readonly heat = uniform(0);

  constructor(renderer: THREE.WebGPURenderer) {
    const fire = bakeFire(renderer);
    const geo = new THREE.SphereGeometry(R, 220, 180, 0, Math.PI * 2, 0, Math.PI * 0.55).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
    // Billows push back from the leading edge, never ahead of it, so what you see never hides how close it is.
    const lump = texture(fire, positionLocal.xy.div(1500).add(vec2(0.31, this.t.mul(0.003)))).level(float(5)).x;
    // The part nearest you stays true to the simulation; further out it rolls back a little.
    const spread = smoothstep(0.99, 0.6, positionLocal.z.negate().div(R));
    mat.positionNode = positionLocal.mul(float(1).sub(lump.mul(spread.mul(0.035).add(0.008))));
    // Two sizes of the same soot, turned against each other so neither repeat shows.
    const flat = positionWorld.xy, slow = texture(fire, flat.div(1500).add(vec2(this.t.mul(0.003), this.t.mul(-0.005))));
    const turned = vec2(flat.x.mul(0.8).sub(flat.y.mul(0.6)), flat.x.mul(0.6).add(flat.y.mul(0.8)));
    const near = texture(fire, turned.div(430).add(slow.x.mul(0.22)).add(vec2(this.t.mul(-0.018), this.t.mul(0.013))));
    const rim = float(1).sub(normalize(normalWorld).dot(normalize(cameraPosition.sub(positionWorld))).abs());
    // Mostly soot, lit from behind through cracks. It only burns white where you look along its edge.
    const thin = smoothstep(0.42, 0.85, slow.x);
    const soot = mix(vec3(0.012, 0.005, 0.004), vec3(0.34, 0.075, 0.02), thin.mul(near.x.mul(0.8).add(0.2)));
    const veins = vec3(1.5, 0.42, 0.1).mul(near.y.mul(thin.mul(0.85).add(0.12)).add(slow.y.mul(near.x).mul(0.55)));
    const edge = vec3(2.4, 1.05, 0.4).mul(rim.pow(6)).mul(near.x.pow(2).mul(1.5).add(near.y.mul(0.9)));
    mat.colorNode = soot.add(veins.mul(this.heat.mul(0.9).add(0.75))).add(edge);
    // Ragged at the outline: it thins out where the soot does, not along a clean curve.
    mat.opacityNode = smoothstep(0.98, 0.8, rim.add(slow.x.sub(0.5).mul(0.5)).add(near.x.sub(0.5).mul(0.42)));
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -5;
    this.mesh.visible = false;

    // Gas thrown off the shell: a loose glow that takes the hardness out of its outline.
    const haze = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const wisps = texture(fire, positionWorld.xy.div(900).add(vec2(this.t.mul(-0.006), this.t.mul(0.008))));
    haze.colorNode = vec3(0.95, 0.27, 0.07).mul(smoothstep(1.0, 0.72, rim)).mul(smoothstep(0.3, 0.8, rim)).mul(wisps.x.mul(1.1).sub(0.18).max(0)).mul(0.8);
    const outer = new THREE.Mesh(geo, haze);
    outer.scale.setScalar(1.05);
    outer.position.z = R * 0.05;
    outer.frustumCulled = false;
    outer.renderOrder = -4;
    this.mesh.add(outer);
  }

  update(w: World, eye: THREE.Vector3, time: number, show: boolean) {
    this.mesh.visible = show;
    if (!show) return;
    this.t.value = time;
    this.heat.value = w.heat;
    this.mesh.position.set(eye.x, eye.y, -w.front + R);
  }
}
