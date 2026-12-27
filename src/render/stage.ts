import * as THREE from 'three/webgpu';
import { Rng } from '../sim/rng';
import { World } from '../sim/world';
import { STAR_DIR } from './palette';

const SPEED = 30, FIELD = 300, REBASE = 130 * 40; // a multiple of the dust's repeat distance, so moving the origin is invisible
const v = new THREE.Vector3(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);

interface Rock { pos: THREE.Vector3; r: number; axis: THREE.Vector3; spin: number; angle: number; variant: number; mesh: THREE.InstancedMesh; index: number }
/** Where the camera sits, relative to the ship: along the flight path, to its side, above it. `x` is where the ship lands across the screen, 0 centre to 1 right edge. */
interface Framing { ahead: number; side: number; up: number; x: number; tilt: number; fov: number }

/** Menu screens each get their own framing of the same flight; the camera glides between them. */
const FRAMINGS = {
  title: { ahead: 15.5, side: -6, up: 2.6, x: 0.4, tilt: 0.09, fov: 40 },
  sheet: { ahead: 26, side: -11, up: 5, x: 0.62, tilt: 0.14, fov: 40 },
} satisfies Record<string, Framing>;
export type FramingName = keyof typeof FRAMINGS;

/**
 * The scene behind the menus: your ship running from the star, filmed from ahead of it.
 * It uses a World with nothing in it, so the ship, trails and dust are drawn by the same code as in play.
 */
export class Stage {
  readonly world = new World(1);
  readonly group = new THREE.Group();
  readonly camera = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 40 };
  private readonly rocks: Rock[] = [];
  private readonly now: Framing = { ...FRAMINGS.title };
  private goal: Framing = FRAMINGS.title;
  private t = 0;
  private readonly fwd = new THREE.Vector3(...STAR_DIR).normalize().negate();
  private readonly side = new THREE.Vector3().crossVectors(this.fwd, UP).normalize();
  private readonly up = new THREE.Vector3().crossVectors(this.side, this.fwd);

  constructor(geos: THREE.BufferGeometry[], mat: THREE.Material) {
    const w = this.world, r = new Rng(11);
    w.asteroids = []; w.bodies = []; w.gates = []; w.events = []; w.front = -1e9;
    w.player.yaw = Math.atan2(-this.fwd.x, -this.fwd.z);
    w.player.pitch = Math.asin(this.fwd.y);
    w.player.vel.copy(this.fwd).multiplyScalar(SPEED);
    w.updateAim();
    const count = 34, meshes = geos.map((g) => { const m = new THREE.InstancedMesh(g, mat, count); m.count = 0; m.frustumCulled = false; this.group.add(m); return m; });
    for (let i = 0; i < count; i++) {
      const variant = i % geos.length, mesh = meshes[variant], a = r.range(0, Math.PI * 2), size = 1.2 + 15 * r.next() ** 3;
      // A tunnel around the flight path, kept clear in the middle where the ship and camera are.
      const off = 26 + size * 1.5 + r.range(0, 110);
      const pos = new THREE.Vector3().addScaledVector(this.side, Math.cos(a) * off).addScaledVector(this.up, Math.sin(a) * off * 0.6).addScaledVector(this.fwd, r.range(-FIELD, FIELD));
      this.rocks.push({ pos, r: size, axis: new THREE.Vector3(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)).normalize(), spin: r.range(0.02, 0.16), angle: r.range(0, 6), variant, mesh, index: mesh.count++ });
    }
  }

  frame(name: FramingName) { this.goal = FRAMINGS[name]; }

  /** Moves everything on. `calm` holds the camera still for people who asked for less motion. */
  update(dt: number, calm: boolean, aspect: number): THREE.Vector3 | null {
    this.t += dt;
    const p = this.world.player, t = this.t, sway = calm ? 0 : 1;
    p.pos.addScaledVector(p.vel, dt);
    let moved: THREE.Vector3 | null = null;
    if (p.pos.length() > REBASE) {
      moved = new THREE.Vector3(Math.round(p.pos.x / 130), Math.round(p.pos.y / 130), Math.round(p.pos.z / 130)).multiplyScalar(-130);
      p.pos.add(moved);
      for (const r of this.rocks) r.pos.add(moved);
    }
    for (const r of this.rocks) {
      const along = v.subVectors(r.pos, p.pos).dot(this.fwd);
      if (along < -FIELD) r.pos.addScaledVector(this.fwd, 2 * FIELD);
      r.angle += r.spin * dt;
      r.mesh.setMatrixAt(r.index, m4.compose(r.pos, q.setFromAxisAngle(r.axis, r.angle), v.setScalar(r.r)));
      r.mesh.instanceMatrix.needsUpdate = true;
    }
    // The pilot is working: small corrections roll and yaw the ship.
    p.yaw = Math.atan2(-this.fwd.x, -this.fwd.z) + sway * (Math.sin(t * 0.37) * 0.07 + Math.sin(t * 0.83) * 0.03);
    p.pitch = Math.asin(this.fwd.y) + sway * Math.sin(t * 0.51 + 1) * 0.04;
    this.world.updateAim();

    const k = 1 - Math.exp(-2.6 * dt), n = this.now, g = this.goal;
    for (const key of Object.keys(n) as (keyof Framing)[]) n[key] += (g[key] - n[key]) * k;
    const c = this.camera;
    c.pos.copy(p.pos).addScaledVector(this.fwd, n.ahead + sway * Math.sin(t * 0.13) * 1.1).addScaledVector(this.side, n.side + sway * Math.sin(t * 0.17 + 1) * 1.2).addScaledVector(this.up, n.up + sway * Math.sin(t * 0.21) * 0.5);
    m4.lookAt(c.pos, p.pos, UP);
    c.quat.setFromRotationMatrix(m4);
    // Aim past the ship so it sits right of centre at any window shape, then lean the horizon.
    const half = Math.tan((n.fov * Math.PI) / 360) * aspect * c.pos.distanceTo(p.pos);
    v.set(-n.x * THREE.MathUtils.clamp(aspect - 0.6, 0, 1) * half, 0, 0).applyQuaternion(c.quat).add(p.pos);
    m4.lookAt(c.pos, v, UP);
    c.quat.setFromRotationMatrix(m4).multiply(q.setFromAxisAngle(v.set(0, 0, 1), n.tilt));
    c.fov = n.fov;
    return moved;
  }
}
