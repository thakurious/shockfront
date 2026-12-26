import * as THREE from 'three/webgpu';
import { Fn, float, length, max, normalView, normalize, pass, positionViewDirection, screenUV, smoothstep, time, uniform, uniformArray, vec2, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { Body, Enemy, Mine, SimEvent, WeaponKind } from '../sim/types';
import type { World } from '../sim/world';
import { T } from '../tuning';
import { Dust, Particles, Ribbons, Shells } from './fx';
import { chunkGeometry, hulkHull, hullMaterial, moduleGeometry, playerGeometry, raiderHull, rockGeometry, rockMaterial } from './models';
import { COL, STAR_DIR, type RGB } from './palette';
import { makeSky } from './sky';

const damp = THREE.MathUtils.damp;
const v = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const q = new THREE.Quaternion(), m4 = new THREE.Matrix4(), o3 = new THREE.Object3D(), col = new THREE.Color();
const MAX_SHOTS = 700, MAX_CHUNKS = 240, LENSES = 4, TRAIL = 22;

interface ShipView { root: THREE.Group; parts: Map<number, THREE.Mesh>; hull: THREE.Mesh; trails: Trail[]; born: number }
interface Beam { path: THREE.Vector3[]; t: number; life: number; col: RGB; width: number }

/** The last few positions of an engine, drawn as a tapering ribbon. */
class Trail {
  pts: THREE.Vector3[] = [];
  private acc = 0;
  constructor(readonly local: THREE.Vector3, readonly width: number, readonly col: RGB) {}
  push(p: THREE.Vector3, dt: number) {
    this.acc += dt;
    if (!this.pts.length) this.pts = Array.from({ length: TRAIL }, () => p.clone());
    this.pts[0].copy(p);
    if (this.acc < 0.02) return;
    this.acc = 0;
    const last = this.pts.pop()!;
    this.pts.unshift(last.copy(p));
  }
}

export class View {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(68, 1, 0.3, 4000);
  readonly particles = new Particles();
  private readonly ribbons = new Ribbons();
  private readonly shells = new Shells();
  private readonly dust = new Dust();
  private pipeline!: THREE.RenderPipeline;
  private sky!: THREE.Group;

  private readonly hullMat = hullMaterial();
  private readonly hulls = { raider: [1, 2, 3, 4, 5].map(raiderHull), hulk: [1, 2, 3].map(hulkHull) };
  private readonly partGeo = { flak: moduleGeometry('flak'), rail: moduleGeometry('rail'), mine: moduleGeometry('mine'), plate: moduleGeometry('plate') };
  private readonly ship = new THREE.Mesh(playerGeometry(), this.hullMat);
  private readonly mounts = [new THREE.Mesh(this.partGeo.flak, this.hullMat), new THREE.Mesh(this.partGeo.flak, this.hullMat)];
  private readonly shield: THREE.Mesh;
  private readonly shieldPower = uniform(0);
  private readonly chunks = new THREE.InstancedMesh(chunkGeometry(), this.hullMat, MAX_CHUNKS);
  private readonly shots: THREE.InstancedMesh;
  private rocks = new THREE.Group();
  private readonly rockGeos = [0, 1, 2, 3].map(rockGeometry);
  private readonly rockMat = rockMaterial();
  private readonly ships = new Map<number, ShipView>();
  private readonly bodies = new Map<number, THREE.Mesh>();
  private readonly mines = new Map<number, THREE.Group>();
  private readonly mineCore: THREE.Mesh;
  private readonly mineRing: THREE.Mesh;
  private beams: Beam[] = [];
  private readonly lights: { light: THREE.PointLight; t: number; life: number; power: number }[] = [];
  private readonly lens = uniformArray(Array.from({ length: LENSES }, () => new THREE.Vector4()), 'vec4');
  private readonly aspect = uniform(1);
  private readonly warp = uniform(0);
  private readonly trails = [
    new Trail(new THREE.Vector3(-1.05, 0, 3.3), 0.19, COL.pulse), new Trail(new THREE.Vector3(1.05, 0, 3.3), 0.19, COL.pulse),
    new Trail(new THREE.Vector3(-3.4, 0.4, 2), 0.09, [0.5, 0.6, 0.65]), new Trail(new THREE.Vector3(3.4, 0.4, 2), 0.09, [0.5, 0.6, 0.65]),
  ];

  private readonly shipQuat = new THREE.Quaternion();
  private bank = 0;
  private lastYaw = 0;
  private readonly offset = new THREE.Vector3(0, 0, 14);
  private boom = 13;
  private shake = 0;
  private readonly tetherPts = Array.from({ length: 24 }, () => new THREE.Vector3());
  private tetherSnap = 0;
  time = 0;

  constructor(readonly renderer: THREE.WebGPURenderer) {
    const { scene } = this;
    const shotGeo = new THREE.CapsuleGeometry(0.14, 1, 2, 6).rotateX(Math.PI / 2);
    this.shots = new THREE.InstancedMesh(shotGeo, new THREE.MeshBasicNodeMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }), MAX_SHOTS);
    this.shots.setColorAt(0, col);
    for (const x of [this.shots, this.chunks]) { x.frustumCulled = false; x.count = 0; }

    const rim = float(1).sub(normalize(normalView).dot(positionViewDirection).abs());
    const shieldMat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    shieldMat.colorNode = vec3(...COL.pulse).mul(rim.pow(2.5)).mul(this.shieldPower);
    this.shield = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 6), shieldMat);
    this.shield.scale.set(4.6, 2.6, 5);

    const coreMat = new THREE.MeshBasicNodeMaterial();
    coreMat.colorNode = vec3(...COL.mine).mul(rim.pow(3).mul(2.4));
    this.mineCore = new THREE.Mesh(new THREE.IcosahedronGeometry(2.1, 5), coreMat);
    const ringMat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    ringMat.colorNode = vec3(...COL.mine).mul(time.mul(9).sin().mul(0.3).add(1.3));
    this.mineRing = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.09, 6, 64), ringMat);

    const sun = new THREE.DirectionalLight(0xffd2a8, 4.2);
    sun.position.set(...STAR_DIR).multiplyScalar(100);
    scene.add(sun, new THREE.HemisphereLight(0x3d8fa8, 0x1a0d0a, 0.55));
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 140, 1.6);
      scene.add(light);
      this.lights.push({ light, t: 1, life: 1, power: 0 });
    }
    scene.add(this.ship, this.shield, this.chunks, this.shots, this.rocks, this.particles.mesh, this.ribbons.mesh, this.shells.group, this.dust.mesh);
    for (const m of this.mounts) { m.visible = false; m.scale.setScalar(0.42); this.ship.add(m); }
    this.ship.userData = { heat: 0, flash: 0, power: 0 };
  }

  async init() {
    const { sky, environment } = await makeSky(this.renderer);
    this.sky = sky;
    this.scene.add(sky);
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.9;

    const scenePass = pass(this.scene, this.camera);
    const color = scenePass.getTextureNode();
    const glow = bloom(color, 0.62, 0.55, 0.85);
    this.pipeline = new THREE.RenderPipeline(this.renderer);
    this.pipeline.outputNode = Fn(() => {
      const uvv = screenUV.toVar(), push = vec2(0).toVar();
      // Mines and blasts bend the picture behind them.
      for (let i = 0; i < LENSES; i++) {
        const L = this.lens.element(i) as unknown as ReturnType<typeof vec4>;
        const d = uvv.sub(L.xy).mul(vec2(this.aspect, 1)).toVar(), r = length(d).max(0.0001), R = max(L.z, 0.0001);
        const k = smoothstep(R, 0, r).mul(smoothstep(0, R.mul(0.12), r)).mul(L.w);
        push.addAssign(d.div(r).mul(k).mul(R).div(vec2(this.aspect, 1)));
      }
      const c = uvv.sub(0.5), edge = c.dot(c);
      const at = uvv.sub(push), split = c.mul(edge).mul(this.warp.add(0.002));
      const rgb = vec3(color.sample(at.sub(split)).x, color.sample(at).y, color.sample(at.add(split)).z).toVar();
      rgb.addAssign(glow.xyz);
      rgb.mulAssign(float(1).sub(edge.mul(0.75)));
      return vec4(rgb, 1);
    })();
    this.lastYaw = 0;
  }

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.aspect.value = w / h;
    this.renderer.setSize(w, h, false);
  }

  /** Point the view at a new run. */
  load(w: World) {
    for (const s of this.ships.values()) this.scene.remove(s.root);
    for (const b of this.bodies.values()) this.scene.remove(b);
    for (const m of this.mines.values()) this.scene.remove(m);
    this.ships.clear(); this.bodies.clear(); this.mines.clear();
    this.beams = [];
    this.scene.remove(this.rocks);
    this.rocks = new THREE.Group();
    for (let k = 0; k < 4; k++) {
      const list = w.asteroids.filter((a) => a.variant === k);
      const mesh = new THREE.InstancedMesh(this.rockGeos[k], this.rockMat, Math.max(1, list.length));
      mesh.count = list.length;
      list.forEach((a, i) => mesh.setMatrixAt(i, m4.compose(a.pos, a.quat, v.setScalar(a.radius * 1.06))));
      mesh.frustumCulled = false;
      this.rocks.add(mesh);
    }
    this.scene.add(this.rocks);
    this.lastYaw = w.player.yaw;
    this.aimQuat(w, this.shipQuat);
    for (const t of this.trails) t.pts = [];
    this.ship.visible = true;
    this.shake = 0;
  }

  private aimQuat(w: World, out: THREE.Quaternion) {
    m4.makeBasis(w.right, w.up, v3.copy(w.fwd).negate());
    return out.setFromRotationMatrix(m4);
  }

  kick(n: number) { this.shake = Math.min(1.4, Math.max(this.shake, n)); }

  private light(p: THREE.Vector3, c: RGB, power: number, life: number) {
    const l = this.lights.reduce((a, b) => (a.t / a.life > b.t / b.life ? a : b));
    l.light.position.copy(p);
    l.light.color.setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
    l.t = 0; l.life = life; l.power = power;
  }

  /** Turn things that happened in the simulation into sparks, light and shake. */
  handle(e: SimEvent, w: World) {
    const P = this.particles, near = (p: THREE.Vector3, r: number) => Math.max(0, 1 - p.distanceTo(w.player.pos) / r);
    switch (e.t) {
      case 'pulse': P.glow(e.pos, 0.9, 0.05, COL.pulse, 0.8, w.player.vel); break;
      case 'flak': {
        const c = e.owner ? COL.threat : COL.flak;
        P.burst(e.pos, 26, 95, 0.35, c, { dir: e.dir, cone: 0.35, gain: 1.3, size: 0.14 });
        P.glow(e.pos, e.owner ? 4 : 2.6, 0.1, c, e.owner ? 1.2 : 0.7);
        this.light(e.pos, c, e.owner ? 900 : 140, 0.12);
        if (!e.owner) this.kick(0.38);
        break;
      }
      case 'rail': {
        const c = e.owner ? COL.threat : COL.rail;
        this.beams.push({ path: e.path, t: 0, life: 0.5, col: c, width: 0.5 + 0.7 * e.power });
        // Your own muzzle flash is right in front of the camera, so it's kept small.
        P.glow(e.path[0], e.owner ? 6 : 1.8, 0.12, c, e.owner ? 1.4 : 0.8);
        this.light(e.path[0], c, e.owner ? 1600 : 180, 0.2);
        for (let i = 0; i < e.path.length; i += 1) if (Math.random() < 0.7) P.burst(e.path[i], 2, 9, 1.1, c, { gain: 0.9, size: 0.1, drag: 1 });
        if (!e.owner) this.kick(0.7);
        break;
      }
      case 'mineLaunch': P.glow(e.pos, 3, 0.2, COL.mine, 1); break;
      case 'mineArm': this.shells.add(e.pos, 26, 0.5, COL.mine, 0.7); this.light(e.pos, COL.mine, 900, 0.4); break;
      case 'blast': {
        const c: RGB = e.kind === 'mine' ? COL.mine : COL.hot;
        this.shells.add(e.pos, e.radius * 1.25, 0.6, c, 1.8);
        P.glow(e.pos, e.radius * 0.9, 0.35, c, 1.5);
        P.burst(e.pos, 160, 95, 1.1, c, { gain: 1.4, size: 0.2 });
        P.burst(e.pos, 26, 22, 1.4, [0.5, 0.2, 0.1], { size: 3.6, stretch: 0, gain: 0.35, from: 5 });
        this.light(e.pos, c, 5000, 0.5);
        this.kick(1.1 * near(e.pos, 190));
        break;
      }
      case 'spark': {
        const c = e.kind === 'rock' ? COL.hot : e.kind === 'shield' ? COL.player : COL.hot;
        P.burst(e.pos, e.kind === 'rock' ? 5 : 7, 34, 0.4, c, { dir: e.dir, cone: 0.9, gain: 1.1, size: 0.09 });
        break;
      }
      case 'crack':
        P.burst(e.pos, 46, 48, 0.8, COL.hot, { gain: 1.6, size: 0.15 });
        P.glow(e.pos, 5, 0.3, COL.hot, 1.3);
        this.shells.add(e.pos, 7, 0.35, COL.hot, 1);
        break;
      case 'rip':
        P.burst(e.pos, 90, 75, 0.9, COL.hot, { dir: e.dir, cone: 0.8, gain: 1.8, size: 0.16 });
        P.glow(e.pos, 8, 0.25, COL.hot, 1.6);
        this.light(e.pos, COL.hot, 2200, 0.3);
        this.tetherSnap = 1;
        this.kick(0.55);
        break;
      case 'kill': {
        const big = e.enemy === 'hulk', s = big ? 2.6 : 1;
        this.shells.add(e.pos, 17 * s, 0.55 * Math.sqrt(s), COL.hot, 1.5);
        P.glow(e.pos, 13 * s, 0.28 * s, COL.hot, 1.7, e.vel);
        P.burst(e.pos, big ? 420 : 130, 62 * Math.sqrt(s), 1.2 * Math.sqrt(s), COL.hot, { gain: 1.7, size: 0.17, vel: v.copy(e.vel).multiplyScalar(0.5), from: 2 * s });
        P.burst(e.pos, big ? 60 : 14, 14 * s, 1.5 * Math.sqrt(s), [0.55, 0.17, 0.07], { size: 3 * Math.sqrt(s), stretch: 0, gain: 0.4, vel: v, from: 3 * s });
        this.light(e.pos, COL.hot, big ? 12000 : 3800, 0.6);
        this.kick((big ? 1.4 : 0.65) * near(e.pos, big ? 400 : 160));
        break;
      }
      case 'impact': P.burst(e.pos, 34, 40, 0.7, COL.hot, { gain: 1.1, size: 0.14 }); P.glow(e.pos, 3.5, 0.2, COL.hot); break;
      case 'equip': P.glow(w.player.pos, 6, 0.25, COL[e.kind], 0.7, w.player.vel); P.burst(w.player.pos, 24, 18, 0.5, COL[e.kind], { vel: w.player.vel }); break;
      case 'throw': P.burst(e.pos, 16, 40, 0.4, e.bomb ? COL.hot : COL.player, { vel: w.player.vel }); this.kick(0.25); break;
      case 'tetherLatch': P.burst(e.pos, 14, 24, 0.35, COL.player, { gain: 1.2 }); break;
      case 'dash': this.kick(0.3); P.burst(e.pos, 40, 45, 0.5, COL.pulse, { dir: v.copy(e.dir).negate(), cone: 0.5, vel: w.player.vel }); break;
      case 'driftKick': P.burst(w.player.pos, 50, 60, 0.5, COL.pulse, { dir: v.copy(w.fwd).negate(), cone: 0.4, gain: 1.3 }); this.kick(0.22); break;
      case 'telegraph': if (e.kind === 'flak') P.glow(e.pos, 2.6, 0.4, COL.threat, 1.3); break;
      case 'spawn': {
        const big = e.enemy === 'hulk';
        this.shells.add(e.pos, big ? 34 : 14, 0.6, COL.threat, 0.8);
        P.glow(e.pos, big ? 22 : 9, 0.4, COL.threat, 1.1);
        P.burst(e.pos, big ? 90 : 30, 60, 0.7, COL.threat);
        break;
      }
      case 'hurt': this.kick(e.hull ? 1.2 : Math.min(0.9, 0.2 + e.amount * 0.018)); this.shieldPower.value = e.hull ? 0 : 2.2; break;
      case 'dead':
        this.ship.visible = false;
        this.shells.add(w.player.pos, 40, 1.3, COL.player, 1.4);
        P.glow(w.player.pos, 26, 0.6, COL.hot, 2);
        P.burst(w.player.pos, 500, 80, 2.4, COL.hot, { gain: 1.8, size: 0.2, drag: 0.9 });
        this.light(w.player.pos, COL.hot, 12000, 1.2);
        break;
    }
  }

  private makeShip(e: Enemy): ShipView {
    const root = new THREE.Group(), set = this.hulls[e.type], hull = new THREE.Mesh(set[e.id % set.length], this.hullMat);
    hull.userData = { heat: 0, flash: 0, power: 0, foe: 1 };
    if (e.type === 'raider') hull.scale.setScalar(1.48);
    root.add(hull);
    const parts = new Map<number, THREE.Mesh>();
    for (const m of e.modules) {
      if (m.kind === 'core') continue;
      const mesh = new THREE.Mesh(this.partGeo[m.kind], this.hullMat);
      mesh.position.copy(m.local);
      if (m.kind === 'flak') mesh.scale.setScalar(1.25);
      mesh.userData = { heat: 0, flash: 0, power: 0, foe: 1 };
      root.add(mesh);
      parts.set(m.id, mesh);
    }
    this.scene.add(root);
    const trails = e.type === 'raider'
      ? [new Trail(new THREE.Vector3(0, 0.3, 5.3), 0.55, [1.5, 0.35, 0.12])]
      : [new Trail(new THREE.Vector3(-5.2, -0.6, 11.4), 1.1, [1.3, 0.4, 0.14]), new Trail(new THREE.Vector3(5.2, -0.6, 11.4), 1.1, [1.3, 0.4, 0.14])];
    return { root, parts, hull, trails, born: this.time };
  }

  private syncShips(w: World, dt: number) {
    const seen = new Set<number>();
    for (const e of w.enemies) {
      seen.add(e.id);
      let s = this.ships.get(e.id);
      if (!s) this.ships.set(e.id, (s = this.makeShip(e)));
      s.root.position.copy(e.pos);
      s.root.quaternion.copy(e.quat);
      // Arrive stretched, as if dropping out of a jump.
      const k = Math.min(1, (this.time - s.born) / 0.3);
      s.root.scale.set(k, k, 1 + (1 - k) * 9);
      const alive = new Set(e.modules.map((m) => m.id));
      for (const [id, mesh] of s.parts) if (!alive.has(id)) { s.root.remove(mesh); s.parts.delete(id); }
      const hurt = 1 - e.core / e.maxCore;
      for (const m of e.modules) {
        const mesh = m.kind === 'core' ? s.hull : s.parts.get(m.id)!;
        const u = mesh.userData;
        u.flash = m.flash;
        u.heat = m.kind === 'core' ? Math.max(0, hurt - 0.35) * 0.7 : m.cracked ? 1 : 0;
        u.power = (m.kind === 'flak' && e.state === 'windup') || (m.kind === 'rail' && e.railAim > 0) ? 2.5 : 0;
        if (m.cracked && Math.random() < dt * 26) this.particles.burst(m.world, 1, 16, 0.6, COL.hot, { size: 0.12, vel: e.vel, from: m.radius * 0.6 });
        // A ship being torn at shakes on the line.
        if (w.tether.mode === 'rip' && w.tether.module === m) mesh.position.copy(m.local).add(v.randomDirection().multiplyScalar(0.34 * w.tether.strain));
        else if (m.kind !== 'core') mesh.position.copy(m.local);
      }
      if (hurt > 0.45 && Math.random() < dt * 20 * hurt) this.particles.burst(e.pos, 1, 6, 1.6, [0.5, 0.16, 0.07], { size: 1.6, stretch: 0, gain: 0.5, from: e.radius * 0.3 });
      for (const t of s.trails) {
        t.push(v.copy(t.local).applyQuaternion(e.quat).add(e.pos), dt);
        this.ribbons.add(t.pts, TRAIL, this.camera.position, t.col, (f) => [t.width * (1 - f * 0.6), (1 - f) ** 1.6 * 0.9]);
      }
      if (e.railAim > 0) {
        const gun = e.modules.find((m) => m.kind === 'rail');
        if (gun) {
          const lock = e.railAim > T.hulk.aimTime - T.hulk.lockTime, f = e.railAim / T.hulk.aimTime;
          const line = [gun.world.clone(), v2.copy(gun.world).addScaledVector(e.railDir, 450).clone()];
          const on = lock ? (Math.sin(this.time * 70) > 0 ? 1.6 : 0.5) : 0.25 + 0.35 * f;
          this.ribbons.add(line, 2, this.camera.position, COL.threat, () => [lock ? 0.34 : 0.13, on]);
          this.particles.glow(gun.world, 1.4 + f * 2.2, 0.06, COL.threat, 0.5, e.vel);
        }
      }
    }
    for (const [id, s] of this.ships) if (!seen.has(id)) { this.scene.remove(s.root); this.ships.delete(id); }
  }

  private syncBodies(w: World, dt: number) {
    let n = 0;
    const seen = new Set<number>();
    const place = (b: Body) => {
      let mesh = this.bodies.get(b.id);
      if (!mesh) {
        mesh = new THREE.Mesh(this.partGeo[b.shape as WeaponKind | 'plate'], this.hullMat);
        mesh.userData = { heat: 0, flash: 0, power: 0 };
        this.scene.add(mesh);
        this.bodies.set(b.id, mesh);
      }
      mesh.position.copy(b.pos);
      mesh.quaternion.copy(b.quat);
      mesh.scale.setScalar(b.shape === 'plate' ? 1 : 0.8);
      mesh.userData.heat = b.bomb ? 1.6 : 0;
      // Loose weapons blink faster as they burn out.
      mesh.userData.power = b.weapon ? 1.2 + Math.sin(this.time * (b.life < 4 ? 22 : 6)) * 1.2 : 0;
      seen.add(b.id);
    };
    for (const b of w.bodies) {
      if (b.shape === 'chunk') {
        if (n >= MAX_CHUNKS) continue;
        this.chunks.setMatrixAt(n++, m4.compose(b.pos, b.quat, v.setScalar(b.radius * Math.min(1, b.life))));
      } else place(b);
      if (b.weapon && !b.held && Math.random() < dt * 14) this.particles.burst(b.pos, 1, 5, 0.8, COL[b.weapon], { size: 0.14, from: 1.4 });
      if (b.thrown > 0) {
        const c = b.bomb ? COL.hot : COL.player;
        this.particles.glow(b.pos, b.bomb ? 2.6 : 1.7, 0.28, c, 0.45);
        if (Math.random() < 0.5) this.particles.burst(b.pos, 1, 14, 0.5, c);
      }
    }
    this.chunks.count = n;
    this.chunks.instanceMatrix.needsUpdate = true;
    for (const [id, m] of this.bodies) if (!seen.has(id)) { this.scene.remove(m); this.bodies.delete(id); }
  }

  private syncMines(w: World) {
    const seen = new Set<number>();
    for (const m of w.mines) {
      seen.add(m.id);
      let g = this.mines.get(m.id);
      if (!g) {
        g = new THREE.Group();
        const r2 = this.mineRing.clone();
        r2.rotation.x = Math.PI / 2;
        g.add(this.mineCore.clone(), this.mineRing.clone(), r2);
        this.scene.add(g);
        this.mines.set(m.id, g);
      }
      const armed = m.arm <= 0;
      g.position.copy(m.pos);
      g.rotation.set(this.time * 2.1, this.time * 3.3, 0);
      g.scale.setScalar(armed ? 1.15 + 0.12 * Math.sin(this.time * 13) + Math.max(0, 0.5 - m.life) * -1.4 : 0.35);
      if (armed) this.infall(m);
    }
    for (const [id, g] of this.mines) if (!seen.has(id)) { this.scene.remove(g); this.mines.delete(id); }
  }

  private infall(m: Mine) {
    for (let i = 0; i < 5; i++) {
      v.randomDirection();
      const r = 14 + Math.random() * 34, s = -(r / 0.62);
      this.particles.spawn(m.pos.x + v.x * r, m.pos.y + v.y * r, m.pos.z + v.z * r, v.x * s, v.y * s, v.z * s, 0.55, COL.mine, 0.8, 0.11, 0.03, 0.1);
    }
  }

  private syncShots(w: World) {
    let n = 0;
    for (const s of w.shots) {
      if (n >= MAX_SHOTS) break;
      const mine = s.owner === 0, pulse = s.kind === 'pulse';
      m4.lookAt(v.set(0, 0, 0), s.vel, v2.set(0, 1, 0));
      q.setFromRotationMatrix(m4);
      const fat = pulse ? 0.85 : mine ? 0.8 : 2.2;
      this.shots.setMatrixAt(n, m4.compose(s.pos, q, v.set(fat, fat, pulse ? 4 : mine ? 3 : 1.1)));
      const c = pulse ? COL.pulse : mine ? COL.flak : COL.threat, g = mine ? 1.6 : 2;
      this.shots.setColorAt(n++, col.setRGB(c[0] * g, c[1] * g, c[2] * g, THREE.LinearSRGBColorSpace));
    }
    this.shots.count = n;
    this.shots.instanceMatrix.needsUpdate = true;
    this.shots.instanceColor!.needsUpdate = true;
  }

  private syncPlayer(w: World, dt: number) {
    const p = w.player;
    // The nose chases the crosshair and the hull banks into turns: the ship always looks like it's working.
    const yawRate = (p.yaw - this.lastYaw) / Math.max(dt, 1e-4);
    this.lastYaw = p.yaw;
    const side = p.vel.dot(w.right) / T.flight.strafe;
    this.bank = damp(this.bank, THREE.MathUtils.clamp(yawRate * 0.28 - side * 0.5, -1.15, 1.15), 7, dt);
    this.aimQuat(w, q).multiply(o3.quaternion.setFromAxisAngle(v.set(0, 0, 1), this.bank));
    this.shipQuat.slerp(q, 1 - Math.exp(-16 * dt));
    this.ship.position.copy(p.pos);
    this.ship.quaternion.copy(this.shipQuat);
    this.ship.userData.flash = damp(this.ship.userData.flash as number, 0, 8, dt);
    this.ship.userData.heat = p.hull <= 1 ? 0.8 : 0;
    this.ship.userData.power = p.dashTime > 0 ? 3 : 0.7 * Math.min(1.5, p.vel.length() / T.flight.forward);

    p.slots.forEach((s, i) => {
      const m = this.mounts[i];
      m.visible = !!s;
      if (!s) return;
      m.geometry = this.partGeo[s.kind];
      m.position.set(i ? 1.75 : -1.75, s.kind === 'mine' ? -0.35 : -0.15, -0.3);
      m.userData = { heat: s.ammo <= 0 ? 1.3 : 0, flash: 0, power: s.charge * 5 };
      if (s.charge > 0) this.particles.glow(v.copy(m.position).add(v2.set(0, 0, -2.6)).applyQuaternion(this.shipQuat).add(p.pos), 0.5 + s.charge * 1.1, 0.05, COL.rail, 0.5 + s.charge, p.vel);
      if (s.ammo <= 0 && Math.random() < dt * 30) this.particles.burst(v.copy(m.position).applyQuaternion(this.shipQuat).add(p.pos), 1, 8, 0.5, COL.hot, { vel: p.vel });
    });

    this.shieldPower.value = damp(this.shieldPower.value, p.grace > 0 ? 0.35 : 0.0, 5, dt);
    this.shield.visible = !p.dead && this.shieldPower.value > 0.01;
    this.shield.position.copy(p.pos);
    this.shield.quaternion.copy(this.shipQuat);

    if (p.dead) return;
    const push = p.dashTime > 0 ? 2.2 : p.drifting ? 0.35 : 0.5 + 0.6 * (p.vel.length() / T.flight.forward);
    this.trails.forEach((t, i) => {
      t.push(v.copy(t.local).applyQuaternion(this.shipQuat).add(p.pos), dt);
      this.ribbons.add(t.pts, TRAIL, this.camera.position, t.col, (f) => [t.width * (1 - f * 0.7), (1 - f) ** 2.4 * (i < 2 ? push * 0.45 : p.drifting ? 1.4 : 0.5)]);
    });
    if (p.drifting && Math.random() < dt * 60 * p.driftCharge) this.particles.burst(p.pos, 2, 14, 0.4, COL.pulse, { from: 2, vel: v.copy(p.vel).multiplyScalar(0.5) });
  }

  private syncTether(w: World, dt: number) {
    const t = w.tether;
    this.tetherSnap = damp(this.tetherSnap, 0, 9, dt);
    if (t.mode === 'idle') return;
    const n = this.tetherPts.length, taut = t.mode === 'rip' ? t.strain : t.mode === 'swing' ? 0.7 : 0.1;
    const wob = t.mode === 'fly' ? 1.6 : t.mode === 'rip' ? 0.35 * t.strain : 0.35 * (1 - taut);
    v2.subVectors(t.tip, w.player.pos);
    v3.crossVectors(v2, w.fwd).normalize();
    if (v3.lengthSq() < 0.5) v3.copy(w.up);
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      this.tetherPts[i].copy(w.player.pos).addScaledVector(v2, f).addScaledVector(v3, Math.sin(f * 19 - this.time * (t.mode === 'rip' ? 90 : 34)) * wob * Math.sin(f * Math.PI));
    }
    const c: RGB = t.mode === 'rip' ? [0.6 + 2.2 * t.strain, 1.4 - 0.5 * t.strain, 1.7 - 1.4 * t.strain] : COL.pulse;
    this.ribbons.add(this.tetherPts, n, this.camera.position, c, () => [0.2 + taut * 0.12, 1.3 + this.tetherSnap]);
    if (t.mode === 'rip' && Math.random() < 0.6) this.particles.burst(t.tip, 2, 30 * t.strain + 8, 0.4, COL.hot, { gain: 1.2, size: 0.11 });
  }

  private syncCamera(w: World, dt: number) {
    const p = w.player, speed = p.vel.length();
    // The camera sits behind the crosshair line and stretches back with speed, so acceleration is something you see.
    this.boom = damp(this.boom, 12.5 + Math.min(7, speed * 0.045) + (p.dead ? 16 : 0), 4, dt);
    v.copy(p.vel).multiplyScalar(-0.028);
    if (v.length() > 3.4) v.setLength(3.4);
    this.offset.lerp(v, 1 - Math.exp(-5 * dt));
    this.camera.position.copy(p.pos).addScaledVector(w.up, 3.9).addScaledVector(w.fwd, -this.boom).add(this.offset);
    // Never let a rock get between the camera and the ship.
    for (const a of w.asteroids) {
      v.subVectors(this.camera.position, a.pos);
      const min = a.radius * 1.12 + 1.5;
      if (v.lengthSq() < min * min) this.camera.position.copy(a.pos).addScaledVector(v.normalize(), min);
    }
    this.aimQuat(w, this.camera.quaternion);
    this.shake = damp(this.shake, 0, 5, dt);
    const s = this.shake ** 2, t = this.time;
    const n = (k: number) => Math.sin(t * 61 + k * 5.1) * 0.6 + Math.sin(t * 97 + k * 9.7) * 0.4;
    this.camera.position.addScaledVector(w.right, n(1) * s * 0.7).addScaledVector(w.up, n(2) * s * 0.7);
    q.setFromEuler(new THREE.Euler(n(3) * s * 0.018, n(4) * s * 0.018, this.bank * 0.07 + n(5) * s * 0.03));
    this.camera.quaternion.multiply(q);
    const fov = 66 + Math.min(20, Math.max(0, speed - 40) * 0.16) + (p.dashTime > 0 ? 8 : 0);
    this.camera.fov = damp(this.camera.fov, fov, 7, dt);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.sky.position.copy(this.camera.position);
    this.dust.vel.value.copy(p.vel);
    this.warp.value = 0.002 + Math.min(0.012, Math.max(0, speed - 80) * 0.0002) + s * 0.012;
  }

  private syncLenses(w: World) {
    const arr = this.lens.array as THREE.Vector4[];
    arr.forEach((l) => l.set(0, 0, 0, 0));
    let i = 0;
    for (const m of w.mines) {
      if (i >= LENSES || m.arm > 0) continue;
      v.copy(m.pos).applyMatrix4(this.camera.matrixWorldInverse);
      if (v.z > -4) continue;
      const depth = -v.z;
      v.applyMatrix4(this.camera.projectionMatrix);
      arr[i++].set(v.x * 0.5 + 0.5, 0.5 - v.y * 0.5, 17 / (2 * depth * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))), -0.55);
    }
  }

  /** Draw the world as it is now. `dt` is game time, so everything slows down together. */
  render(w: World, dt: number) {
    this.time += dt;
    this.syncCamera(w, dt);
    this.ribbons.begin();
    this.syncShips(w, dt);
    this.syncBodies(w, dt);
    this.syncMines(w);
    this.syncShots(w);
    this.syncPlayer(w, dt);
    this.syncTether(w, dt);
    for (const b of this.beams) {
      b.t += dt;
      const k = 1 - b.t / b.life;
      if (k > 0) this.ribbons.add(b.path, b.path.length, this.camera.position, b.col, () => [b.width * (0.35 + k * 0.65), k * k * 2.4]);
    }
    this.beams = this.beams.filter((b) => b.t < b.life);
    this.ribbons.end();
    this.shells.update(dt);
    for (const l of this.lights) {
      l.t += dt;
      l.light.intensity = l.power * Math.max(0, 1 - l.t / l.life) ** 2;
    }
    this.syncLenses(w);
    this.particles.update(this.time);
    this.pipeline.render();
  }

  /** World position to CSS pixels. Returns false if it's off screen; the point then gives the direction to it. */
  project(p: THREE.Vector3, out: THREE.Vector2, w: number, h: number): boolean {
    v.copy(p).applyMatrix4(this.camera.matrixWorldInverse);
    const behind = v.z > -0.3;
    if (behind) {
      const l = Math.hypot(v.x, v.y) || 1;
      out.set(v.x / l, -v.y / l);
      return false;
    }
    v.applyMatrix4(this.camera.projectionMatrix);
    if (Math.abs(v.x) > 0.97 || Math.abs(v.y) > 0.95) {
      out.set(v.x * this.camera.aspect, -v.y).normalize();
      return false;
    }
    out.set((v.x * 0.5 + 0.5) * w, (0.5 - v.y * 0.5) * h);
    return true;
  }
}
