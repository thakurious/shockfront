import * as THREE from 'three/webgpu';
import { retire } from './retire';
import { Fn, float, length, max, mix, normalView, normalize, pass, positionGeometry, positionViewDirection, screenUV, smoothstep, time, uniform, uniformArray, vec2, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { Body, Enemy, Mine, SimEvent, WeaponKind } from '../sim/types';
import type { World } from '../sim/world';
import { T } from '../tuning';
import { Dust, Particles, Ribbons, Shells } from './fx';
import { Front } from './front';
import { chunkGeometry, gateGeometry, hulkHull, hullMaterial, moduleGeometry, playerGeometry, raiderHull, rockGeometry, rockMaterial } from './models';
import { COL, STAR_DIR, type RGB } from './palette';
import { makeSky } from './sky';
import { Stage } from './stage';

const damp = THREE.MathUtils.damp;
const v = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const q = new THREE.Quaternion(), m4 = new THREE.Matrix4(), o3 = new THREE.Object3D(), col = new THREE.Color();
/** Where each weapon mount sits on the ship: inner pair by the engines, outer pair out on the wings. */
const MOUNTS: [number, number, number][] = [[-1.75, -0.15, -0.3], [1.75, -0.15, -0.3], [-2.85, -0.45, 0.75], [2.85, -0.45, 0.75]];
const MAX_SHOTS = 700, MAX_CHUNKS = 240, LENSES = 4, TRAIL = 22;

export interface ShipView { root: THREE.Group; parts: Map<number, THREE.Mesh>; hull: THREE.Mesh; trails: Trail[]; born: number }
interface Beam { path: THREE.Vector3[]; t: number; life: number; col: RGB; width: number }

/** The last few positions of an engine, drawn as a tapering ribbon. */
export class Trail {
  pts: THREE.Vector3[] = [];
  protected acc = 0;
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
  particles: Pick<Particles, 'mesh' | 'spawn' | 'burst' | 'glow' | 'shift' | 'update'> = new Particles();
  protected readonly ribbons = new Ribbons();
  protected readonly shells = new Shells();
  protected readonly dust = new Dust();
  protected pipeline!: THREE.RenderPipeline;
  protected sky!: THREE.Group;

  protected readonly hullMat = hullMaterial();
  protected readonly hulls = { raider: [1, 2, 3, 4, 5].map(raiderHull), hulk: [1, 2, 3].map(hulkHull) };
  protected readonly partGeo: Record<WeaponKind | 'plate', THREE.BufferGeometry> = {
    flak: moduleGeometry('flak'), rail: moduleGeometry('rail'), mine: moduleGeometry('mine'),
    rotary: moduleGeometry('rotary'), swarm: moduleGeometry('swarm'), lance: moduleGeometry('lance'),
    arc: moduleGeometry('arc'), mortar: moduleGeometry('mortar'), repeater: moduleGeometry('repeater'), harpoon: moduleGeometry('harpoon'),
    plate: moduleGeometry('plate'),
  };
  protected readonly ship = new THREE.Mesh(playerGeometry(), this.hullMat);
  protected readonly mounts = MOUNTS.map(() => new THREE.Mesh(this.partGeo.flak, this.hullMat));
  protected readonly shield: THREE.Mesh;
  protected readonly shieldPower = uniform(0);
  protected readonly chunks = new THREE.InstancedMesh(chunkGeometry(), this.hullMat, MAX_CHUNKS);
  protected readonly shots: THREE.InstancedMesh;
  protected rocks = new THREE.Group();
  protected rockMeshes: THREE.InstancedMesh[] = [];
  protected rockCount = -1;
  protected front!: Front;
  protected readonly sun = new THREE.DirectionalLight(0xffd2a8, 4.2);
  protected readonly gates: THREE.Mesh[];
  protected readonly membranes: THREE.Mesh[];
  protected readonly open = uniform(0);
  protected readonly heat = uniform(0);
  protected readonly flash = uniform(0);
  calm = false;
  protected readonly rockGeos = [0, 1, 2, 3].map(rockGeometry);
  protected readonly rockMat = rockMaterial();
  protected readonly ships = new Map<number, ShipView>();
  protected readonly bodies = new Map<number, THREE.Mesh>();
  protected readonly mines = new Map<number, THREE.Group>();
  protected readonly mineCore: THREE.Mesh;
  protected readonly mineRing: THREE.Mesh;
  protected beams: Beam[] = [];
  protected readonly lights: { light: THREE.PointLight; t: number; life: number; power: number }[] = [];
  protected readonly lens = uniformArray(Array.from({ length: LENSES }, () => new THREE.Vector4()), 'vec4');
  protected readonly aspect = uniform(1);
  protected readonly warp = uniform(0);
  protected readonly trails = [
    new Trail(new THREE.Vector3(-1.05, 0, 3.3), 0.19, COL.pulse), new Trail(new THREE.Vector3(1.05, 0, 3.3), 0.19, COL.pulse),
    new Trail(new THREE.Vector3(-3.4, 0.4, 2), 0.09, [0.5, 0.6, 0.65]), new Trail(new THREE.Vector3(3.4, 0.4, 2), 0.09, [0.5, 0.6, 0.65]),
  ];

  /** Where the mounts are on this hull. */
  protected mountsAt = MOUNTS;
  protected readonly shipQuat = new THREE.Quaternion();
  protected bank = 0;
  protected lastYaw = 0;
  protected readonly offset = new THREE.Vector3(0, 0, 14);
  protected boom = 13;
  protected shake = 0;
  protected readonly tetherPts = Array.from({ length: 24 }, () => new THREE.Vector3());
  protected tetherSnap = 0;
  time = 0;
  /** From the settings screen. */
  protected readonly look = { fov: 66, shake: 1 };
  protected readonly glow = uniform(0.62);
  protected readonly fringe = uniform(1);
  readonly stage: Stage;
  protected staged = false;

  constructor(readonly renderer: THREE.WebGPURenderer) {
    const { scene } = this;
    this.stage = new Stage(this.rockGeos, this.rockMat);
    this.stage.group.visible = false;
    scene.add(this.stage.group);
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

    const gateGeo = gateGeometry(T.sector.gateRadius);
    this.gates = [0, 1, 2].map(() => new THREE.Mesh(gateGeo, this.hullMat));
    // Open rings hold a thin skin of light: clear in the middle, so you can see where you're going.
    const skin = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const off = length(positionGeometry.xy).div(T.sector.gateRadius);
    skin.colorNode = vec3(...COL.pulse).mul(off.pow(9).mul(0.42).add(off.mul(14).sub(time.mul(3)).sin().max(0).pow(8).mul(off.pow(2)).mul(0.07)).add(0.012)).mul(this.open);
    const disc = new THREE.CircleGeometry(T.sector.gateRadius, 64);
    this.membranes = this.gates.map((g) => { const m = new THREE.Mesh(disc, skin); g.add(m); g.visible = false; g.userData = { heat: 0, flash: 0, power: 0 }; return m; });
    scene.add(...this.gates);

    const { sun } = this;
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
    this.front = new Front(this.renderer);
    this.scene.add(this.front.mesh);

    const scenePass = pass(this.scene, this.camera);
    const color = scenePass.getTextureNode();
    const glow = bloom(color, 1, 0.55, 0.85);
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
      // Air doesn't shimmer in a vacuum, but the gas thrown off the front does.
      push.addAssign(vec2(uvv.y.mul(70).add(time.mul(9)).sin(), uvv.x.mul(60).sub(time.mul(7)).sin()).mul(this.heat.pow(3)).mul(0.0011).mul(this.fringe));
      const c = uvv.sub(0.5), edge = c.dot(c);
      const at = uvv.sub(push), split = c.mul(edge).mul(this.warp.add(0.002)).mul(this.fringe);
      const rgb = vec3(color.sample(at.sub(split)).x, color.sample(at).y, color.sample(at.add(split)).z).toVar();
      rgb.addAssign(glow.xyz.mul(this.glow));
      rgb.mulAssign(float(1).sub(edge.mul(0.75)));
      rgb.addAssign(vec3(0.75, 0.17, 0.035).mul(edge.pow(1.7)).mul(this.heat.pow(2)));
      rgb.assign(mix(rgb, vec3(3.2, 2.7, 2.2), this.flash));
      return vec4(rgb, 1);
    })();
    this.lastYaw = 0;
  }

  tune(o: { fov: number; glow: number; lens: boolean; shake: number }) {
    this.look.fov = o.fov;
    this.look.shake = o.shake;
    this.glow.value = 0.62 * o.glow;
    this.fringe.value = o.lens ? 1 : 0;
  }

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.aspect.value = w / h;
  }

  /** Point the view at a new run. */
  load(w: World) {
    this.staged = false;
    this.stage.group.visible = false;
    for (const s of this.ships.values()) retire(s.root);
    for (const b of this.bodies.values()) retire(b);
    for (const m of this.mines.values()) retire(m);
    this.ships.clear(); this.bodies.clear(); this.mines.clear();
    this.beams = [];
    if (!this.rockMeshes.length) this.rockMeshes = this.rockGeos.map((g) => {
      const mesh = new THREE.InstancedMesh(g, this.rockMat, 80);
      mesh.frustumCulled = false;
      this.rocks.add(mesh);
      return mesh;
    });
    this.rockCount = -1;
    this.flash.value = 0;
    this.lastYaw = w.player.yaw;
    this.aimQuat(w, this.shipQuat);
    for (const t of this.trails) t.pts = [];
    this.ship.visible = true;
    this.shake = 0;
  }

  /** Rocks never move, but the front eats them, and every sector has its own. */
  protected syncRocks(w: World) {
    if (w.asteroids.length === this.rockCount) return;
    this.rockCount = w.asteroids.length;
    this.rockMeshes.forEach((mesh, k) => {
      let n = 0;
      for (const a of w.asteroids) if (a.variant === k && n < 80) mesh.setMatrixAt(n++, m4.compose(a.pos, a.quat, v.setScalar(a.radius * 1.06)));
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    });
  }

  protected syncChase(w: World, dt: number) {
    const show = !this.staged, heat = show && !w.player.dead ? w.heat : 0;
    this.heat.value = damp(this.heat.value, heat, 6, dt);
    this.flash.value = damp(this.flash.value, 0, 7.5, dt);
    this.open.value = damp(this.open.value, w.drive >= 1 ? 1 : 0, 3, dt);
    this.front.update(w, this.camera.position, this.time, show);
    const h = this.heat.value;
    this.sun.intensity = 4.2 + h * h * 7;
    this.sun.color.setRGB(1, 0.65 - h * 0.28, 0.4 - h * 0.28, THREE.LinearSRGBColorSpace);
    this.gates.forEach((g, i) => {
      const gate = w.gates[i];
      g.visible = show && !!gate && w.gapTo(gate.pos) > 0;
      if (!g.visible) return;
      g.position.copy(gate.pos);
      g.rotation.z = this.time * 0.05 * (i % 2 ? 1 : -1);
      g.userData.power = this.open.value * 2.4 - 0.75;
      this.membranes[i].visible = this.open.value > 0.02;
    });
    // Embers thrown ahead of the front stream past you, thicker the closer it is.
    if (h > 0.02) for (let i = 0, n = Math.random() + h * h * 260 * dt; i < Math.floor(n); i++) {
      v.randomDirection().multiplyScalar(18 + Math.random() * 60).add(this.camera.position);
      this.particles.spawn(v.x, v.y, v.z + 30, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, w.player.vel.z - 60 - Math.random() * 120, 0.7 + Math.random() * 0.6, COL.hot, 0.5 + h, 0.09 + Math.random() * 0.09, 0.02, 0.3);
    }
  }

  protected aimQuat(w: World, out: THREE.Quaternion) {
    m4.makeBasis(w.right, w.up, v3.copy(w.fwd).negate());
    return out.setFromRotationMatrix(m4);
  }

  kick(n: number) { this.shake = Math.min(1.4, Math.max(this.shake, n * this.look.shake)); }

  protected light(p: THREE.Vector3, c: RGB, power: number, life: number) {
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
        const c = e.owner ? COL.threat : e.hot ? COL.hot : COL.flak;
        P.burst(e.pos, e.hot ? 44 : 26, 95, 0.35, c, { dir: e.dir, cone: 0.35, gain: 1.3, size: 0.14 });
        P.glow(e.pos, e.owner ? 4 : 2.6, 0.1, c, e.owner ? 1.2 : 0.7);
        this.light(e.pos, c, e.owner ? 900 : 140, 0.12);
        if (!e.owner) this.kick(0.38);
        break;
      }
      case 'rail': {
        const c = e.owner ? COL.threat : e.hot ? COL.hot : COL.rail;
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
      case 'burnt': {
        const big = e.enemy === 'hulk';
        P.glow(e.pos, big ? 26 : 12, 0.5, COL.hot, 1.6);
        P.burst(e.pos, big ? 180 : 60, 90, 1, COL.hot, { gain: 1.6, dir: v.set(0, 0, -1), cone: 0.8 });
        break;
      }
      case 'driveReady':
        for (const g of w.gates) { this.shells.add(g.pos, 48, 0.7, COL.pulse, 0.45); P.burst(g.pos, 60, 70, 1, COL.pulse, { gain: 1.4, from: 24 }); }
        break;
      case 'jump': this.flash.value = this.calm ? 0.45 : 1; this.kick(1.1); this.camera.fov = Math.min(120, this.camera.fov + 28); break;
      case 'sector':
        if (e.n === 1) break;
        // Same ship, new place: carry the engine trails over and drop everything else.
        for (const t of this.trails) for (const p of t.pts) p.add(e.moved);
        this.beams = [];
        this.rockCount = -1;
        this.open.value = 0;
        break;
      case 'hurt': this.kick(e.cause === 'front' ? 0.5 : e.hull ? 1.2 : Math.min(0.9, 0.2 + e.amount * 0.018)); this.shieldPower.value = e.hull ? 0 : 2.2; break;
      case 'dead':
        this.ship.visible = false;
        this.shells.add(w.player.pos, 90, 1.5, COL.hot, 0.55);
        P.glow(w.player.pos, 26, 0.6, COL.hot, 2);
        P.burst(w.player.pos, 500, 80, 2.4, COL.hot, { gain: 1.8, size: 0.2, drag: 0.9 });
        this.light(w.player.pos, COL.hot, 12000, 1.2);
        break;
    }
  }

  protected makeShip(e: Enemy): ShipView {
    const root = new THREE.Group(), set = this.hulls[e.type === 'raider' ? 'raider' : 'hulk'], hull = new THREE.Mesh(set[e.id % set.length], this.hullMat);
    hull.userData = { heat: 0, flash: 0, power: 0, foe: 1 };
    if (e.type === 'raider') hull.scale.setScalar(1.48);
    root.add(hull);
    const parts = new Map<number, THREE.Mesh>();
    for (const m of e.modules) {
      if (m.kind === 'core') continue;
      const mesh = new THREE.Mesh(this.partGeo[m.kind === 'emitter' ? 'plate' : m.kind], this.hullMat);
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

  protected syncShips(w: World, dt: number) {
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
      for (const [id, mesh] of s.parts) if (!alive.has(id)) { retire(mesh); s.parts.delete(id); }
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
      if (hurt > 0.45) this.smoulder(e, hurt, dt);
      this.shipEngines(e, s, dt);
      if (e.railAim > 0) {
        const gun = e.modules.find((m) => m.kind === 'rail');
        if (gun) {
          const lock = e.railAim > e.aimTime - e.lockTime, f = e.railAim / e.aimTime;
          const line = [gun.world.clone(), v2.copy(gun.world).addScaledVector(e.railDir, e.capital ? 1200 : 450).clone()], wide = e.capital ? 5 : 1;
          const on = lock ? (Math.sin(this.time * 70) > 0 ? 1.6 : 0.5) : 0.25 + 0.35 * f;
          this.ribbons.add(line, 2, this.camera.position, COL.threat, () => [(lock ? 0.34 : 0.13) * wide, on]);
          this.particles.glow(gun.world, (1.4 + f * 2.2) * wide, 0.06, COL.threat, 0.5, e.vel);
        }
      }
    }
    for (const [id, s] of this.ships) if (!seen.has(id)) { retire(s.root); this.ships.delete(id); }
  }

  /** A ship about to come apart. */
  protected smoulder(e: Enemy, hurt: number, dt: number) {
    if (Math.random() < dt * 20 * hurt) this.particles.burst(e.pos, 1, 6, 1.6, [0.5, 0.16, 0.07], { size: 1.6, stretch: 0, gain: 0.5, from: e.radius * 0.3 });
  }

  protected shipEngines(e: Enemy, s: ShipView, dt: number) {
    for (const t of s.trails) {
      t.push(v.copy(t.local).applyQuaternion(e.quat).add(e.pos), dt);
      this.ribbons.add(t.pts, TRAIL, this.camera.position, t.col, (f) => [t.width * (1 - f * 0.6), (1 - f) ** 1.6 * 0.9]);
    }
  }

  /** Something loose, or on its way at someone. */
  protected looseFx(b: Body, dt: number) {
    if (b.weapon && !b.held && Math.random() < dt * 14) this.particles.burst(b.pos, 1, 5, 0.8, COL[b.weapon], { size: 0.14, from: 1.4 });
    if (b.thrown > 0) {
      const c = b.bomb ? COL.hot : COL.player;
      this.particles.glow(b.pos, b.bomb ? 2.6 : 1.7, 0.28, c, 0.45);
      if (Math.random() < 0.5) this.particles.burst(b.pos, 1, 14, 0.5, c);
    }
  }

  protected syncBodies(w: World, dt: number) {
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
      this.looseFx(b, dt);
    }
    this.chunks.count = n;
    this.chunks.instanceMatrix.needsUpdate = true;
    for (const [id, m] of this.bodies) if (!seen.has(id)) { retire(m); this.bodies.delete(id); }
  }

  protected syncMines(w: World) {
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
    for (const [id, g] of this.mines) if (!seen.has(id)) { retire(g); this.mines.delete(id); }
  }

  protected infall(m: Mine) {
    for (let i = 0; i < 5; i++) {
      v.randomDirection();
      const r = 14 + Math.random() * 34, s = -(r / 0.62);
      this.particles.spawn(m.pos.x + v.x * r, m.pos.y + v.y * r, m.pos.z + v.z * r, v.x * s, v.y * s, v.z * s, 0.55, COL.mine, 0.8, 0.11, 0.03, 0.1);
    }
  }

  protected syncShots(w: World) {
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

  /** The nose chases the crosshair and the hull banks into turns: the ship always looks like it's working. */
  protected attitude(w: World, dt: number) {
    const p = w.player, yawRate = (p.yaw - this.lastYaw) / Math.max(dt, 1e-4), side = p.vel.dot(w.right) / T.flight.strafe;
    this.lastYaw = p.yaw;
    this.bank = damp(this.bank, THREE.MathUtils.clamp(yawRate * 0.28 - side * 0.5, -1.15, 1.15), 7, dt);
    this.aimQuat(w, q).multiply(o3.quaternion.setFromAxisAngle(v.set(0, 0, 1), this.bank));
    this.shipQuat.slerp(q, 1 - Math.exp(-16 * dt));
  }

  protected syncPlayer(w: World, dt: number) {
    const p = w.player;
    this.attitude(w, dt);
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
      m.position.set(...this.mountsAt[i]);
      if (s.kind === 'mine') m.position.y -= 0.2;
      m.userData = { heat: s.ammo <= 0 ? 1.3 : Math.max(0, s.heat - 0.35) * 1.1, flash: 0, power: s.charge * 5 };
      if (s.charge > 0) this.charging(m.position, s.charge, p.vel);
      if (s.ammo <= 0 && Math.random() < dt * 30) this.particles.burst(v.copy(m.position).applyQuaternion(this.shipQuat).add(p.pos), 1, 8, 0.5, COL.hot, { vel: p.vel });
    });

    this.shieldPower.value = damp(this.shieldPower.value, p.grace > 0 ? 0.35 : 0.0, 5, dt);
    this.shield.visible = !p.dead && this.shieldPower.value > 0.01;
    this.shield.position.copy(p.pos);
    this.shield.quaternion.copy(this.shipQuat);

    if (p.dead) return;
    const push = p.dashTime > 0 ? 2.2 : p.drifting ? 0.35 : 0.5 + 0.6 * (p.vel.length() / T.flight.forward);
    this.engines(w, dt, push);
    if (p.drifting) this.sliding(w, dt);
  }

  protected charging(at: THREE.Vector3, k: number, vel: THREE.Vector3) { this.particles.glow(v.copy(at).add(v2.set(0, 0, -2.6)).applyQuaternion(this.shipQuat).add(this.ship.position), 0.5 + k * 1.1, 0.05, COL.rail, 0.5 + k, vel); }

  protected sliding({ player: p }: World, dt: number) {
    if (Math.random() < dt * 60 * p.driftCharge) this.particles.burst(p.pos, 2, 14, 0.4, COL.pulse, { from: 2, vel: v.copy(p.vel).multiplyScalar(0.5) });
  }

  protected engines(w: World, dt: number, push: number) {
    const p = w.player;
    this.trails.forEach((t, i) => {
      t.push(v.copy(t.local).applyQuaternion(this.shipQuat).add(p.pos), dt);
      this.ribbons.add(t.pts, TRAIL, this.camera.position, t.col, (f) => [t.width * (1 - f * 0.7), (1 - f) ** 2.4 * (i < 2 ? push * 0.45 : p.drifting ? 1.4 : 0.5)]);
    });
  }

  protected syncTether(w: World, dt: number) {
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

  protected stageCamera() {
    const c = this.stage.camera, { camera } = this;
    camera.position.copy(c.pos);
    camera.quaternion.copy(c.quat);
    camera.fov = c.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.sky.position.copy(camera.position);
    this.dust.vel.value.copy(this.stage.world.player.vel);
    this.warp.value = 0.002;
  }

  protected syncCamera(w: World, dt: number) {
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
    const fov = this.look.fov + Math.min(20, Math.max(0, speed - 40) * 0.16) + (p.dashTime > 0 ? 8 : 0);
    this.camera.fov = damp(this.camera.fov, fov, 7, dt);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.sky.position.copy(this.camera.position);
    this.dust.vel.value.copy(p.vel);
    this.warp.value = 0.002 + Math.min(0.012, Math.max(0, speed - 80) * 0.0002) + s * 0.012;
  }

  protected syncLenses(w: World) {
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

  /** Draw the menu scene instead of a run. */
  renderStage(dt: number, calm: boolean) {
    const { stage } = this;
    if (!this.staged) { this.load(stage.world); this.staged = true; stage.group.visible = true; }
    const moved = stage.update(dt, calm, this.camera.aspect);
    if (moved) for (const t of this.trails) t.pts.forEach((p) => p.add(moved));
    this.render(stage.world, dt);
  }

  /** Draw the world as it is now. `dt` is game time, so everything slows down together. */
  render(w: World, dt: number) {
    this.time += dt;
    if (this.staged) this.stageCamera(); else this.syncCamera(w, dt);
    this.ribbons.begin();
    this.syncRocks(w);
    this.syncChase(w, dt);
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
