import * as THREE from 'three/webgpu';
import { retire } from '../render/retire';
import {
  Fn, If, cameraPosition, dot, float, length, max, mix, normalGeometry, normalWorld, normalize, positionGeometry, positionWorld, renderOutput, screenUV, smoothstep, step as reach, texture, texture3D, time, uniform, uniformArray, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import type { RGB } from '../render/palette';
import { Trail, View, type ShipView } from '../render/view';
import { T } from '../tuning';
import type { OpenWorld } from '../sim/openWorld';
import { CLIFF_SHAPES, ROCK_SHAPES, shapeOf } from '../sim/rockShape';
import { KM, rigAt, type Beacon, type Comet, type Planet, type RegionKind, type Rock, type Site, type SiteKind } from '../sim/space';
import type { Body, Enemy, EnemyType, Mine, SimEvent } from '../sim/types';
import type { World } from '../sim/world';
import { NOZZLES } from '../forge/fighter';
import { Forge, vec } from '../forge/kit';
import { toGeometry } from './forged';
import { limb, loadAssets, rockGeometry, type Assets } from './assets';
import { Blasts } from './blasts';
import { Cockpit } from './cockpit';
import { Embers, Grit, Hulks, Shards, brokenMaterial, scrapGeometry } from './debris';
import { mineBody, shieldSkin } from './effects';
import { Gas } from './gas';
import { Flashes, Puffs, Tracers, Wakes } from './gunfire';
import { Scars } from './scars';
import { Plumes } from './plumes';
import { Stars } from './stars';
import { Yard, type Made } from './yard';
import type { Order } from './yard.worker';
import { gunMaterial, partMaterial, perObject, rockMaterial } from './surface';
import { ARRIVE, COVER } from '../sim/enemies';
import type { Mount } from '../forge/vessel';

const damp = THREE.MathUtils.damp, lerp = THREE.MathUtils.lerp;
const v = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), q = new THREE.Quaternion(), m4 = new THREE.Matrix4();
/** Rocks are drawn at three levels of detail, picked by how big they look. */
const LODS = [{ detail: 38, max: 40 }, { detail: 11, max: 160 }, { detail: 3, max: 900 }];
const FX = 1;
/** Which of the six scanned stones each region is mostly made of. */
const STONE: Record<RegionKind, [number, number]> = { slate: [0, 1], dust: [3, 2], ice: [1, 0], yard: [4, 0], canyon: [0, 4], rings: [5, 1], plasma: [1, 5], void: [0, 5] };
/** How many steps the light shafts take towards the star. */
const SHAFTS = 12;
/** Where the piece came off the moon. */
const BITE = new THREE.Vector3(0.62, 0.3, 0.72).normalize();

interface Dying { root: THREE.Group; made: Made; type: EnemyType; long: number; vel: THREE.Vector3; axis: THREE.Vector3; rate: number; t: number; next: number; end: number }
interface RockBatch { mesh: THREE.InstancedMesh; size: THREE.InstancedBufferAttribute; seed: THREE.InstancedBufferAttribute; spin: THREE.InstancedBufferAttribute; n: number }

/** The realistic look: same events and same world as `View`, drawn with real scale, light that has one source, and gas. */
export class OpenView extends View {
  gas!: Gas;
  private assets!: Assets;
  private target!: THREE.RenderTarget;
  private cabinTarget!: THREE.RenderTarget;
  private readonly inCabin = uniform(0);
  private blend!: THREE.QuadMesh;
  private final!: THREE.RenderPipeline;
  private batches: RockBatch[][] = [];
  private readonly wreckMeshes = new Map<string, THREE.Mesh[]>();
  private readonly worldMeshes = new Map<Planet, THREE.Group>();
  private readonly cometMeshes = new Map<Comet, THREE.Group>();
  private readonly beaconMeshes = new Map<Beacon, THREE.Group>();
  private hardware!: THREE.MeshStandardNodeMaterial;
  private guns!: THREE.MeshStandardNodeMaterial;
  private wreckMat!: THREE.MeshStandardNodeMaterial;
  readonly yard = new Yard();
  /** Your paint, small ships' paint, and the paint on anything built at a thousandth of its size. */
  private skins!: Record<'player' | 'light' | 'great', THREE.MeshStandardNodeMaterial>;
  private readonly stars = new Stars();
  private readonly sunDir = uniform(new THREE.Vector3(0, 0, 1));
  private readonly starAt = uniform(new THREE.Vector4());
  private readonly exposure = uniform(1);
  private readonly fill = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  private stale = 0;
  private closed = 0;
  private moonGeo: THREE.BufferGeometry | null = null;
  private wave = 0;
  private burn = 0;
  /** Held to look over your shoulder: 0 ahead, 1 straight back past the ship at what's coming. */
  lookBack = false;
  private back = 0;
  private leadYaw = 0;
  private leadPitch = 0;
  /** Sitting in the ship instead of watching it. */
  cockpit = false;
  /** Behind the menus: the ship seen from ahead, with the star over its shoulder. `x` and `y` are where the star sits in the frame, from its middle. */
  showcase: { x: number; y: number; far: number; side: number; low: number } | null = null;
  private showTime = 0;
  /** For anyone who asked for less light thrown at them. */
  softFlashes = false;
  private inside = false;
  private cabin!: Cockpit;
  private readonly head = new THREE.Vector3();
  /** Which way the camera is turned, always a little behind the ship. */
  private readonly eyes = new THREE.Quaternion();
  private readonly sway = new THREE.Vector3();
  private fresh = true;
  private csm: CSMShadowNode | null = null;
  readonly blasts = new Blasts();
  readonly embers = new Embers();
  private shards!: Shards;
  private readonly wreckage = new Hulks();
  private plumes!: Plumes;
  private grit!: Grit;
  private broken!: Record<'player' | 'light' | 'great', THREE.MeshStandardNodeMaterial>;
  private readonly built = new Map<number, Made>();
  private skin!: ReturnType<typeof shieldSkin>;
  private mineLook!: ReturnType<typeof mineBody>;
  // Gunfire.
  private flashes!: Flashes;
  puffs!: Puffs;
  private wakes!: Wakes;
  private readonly tracers = new Tracers();
  private scars!: Scars;
  /** How far each mount is knocked back, and how hot its barrels are. */
  private readonly knock = [0, 0, 0, 0];
  private readonly glowing = [0, 0, 0, 0];
  /** The view thrown up and aside by a shot: angle and speed of a stiff spring. Your aim doesn't move, only your head. */
  private readonly jolt = new THREE.Vector4();
  private readonly spent = new WeakSet<object>();
  private readonly born = new WeakMap<object, number>();
  private step = 0.016;
  private dying: Dying[] = [];
  /** The front did something you could hear: how near it was, 0 to 1, and which side. For the sound. */
  onFront: ((what: 'plume' | 'bolt', near: number, side: number) => void) | null = null;
  /** A second of extra thrust after a dash or a kick, for the exhaust to show. */
  private surge = 0;

  constructor(renderer: THREE.WebGPURenderer) {
    super(renderer);
    const { scene, camera } = this;
    camera.near = 0.6; camera.far = 4.0e6;
    // One light: the star. Everything else is gas giving some of it back.
    for (const o of [...scene.children]) if (o instanceof THREE.HemisphereLight) scene.remove(o);
    for (const g of this.gates) scene.remove(g);
    scene.add(this.fill, this.stars.mesh, this.sun.target);
    scene.remove(this.particles.mesh, this.shells.group);
    this.particles = this.embers;
    scene.add(this.embers.mesh, this.wreckage.group);
    // Anything that only adds light is drawn after the gas, so nearby sparks aren't dimmed by clouds far behind them.
    for (const o of [this.particles.mesh, this.ribbons.mesh, this.dust.mesh, this.shots, this.shield]) o.layers.set(FX);
    this.dust.gain.value = 0.3;
    this.mountsAt = [[-1.32, -0.72, -0.9], [1.32, -0.72, -0.9], [-2.72, 0.02, 0.7], [2.72, 0.02, 0.7]];
    this.trails.length = 0;
    this.trails.push(...[-1, 1].map((s) => new Trail(new THREE.Vector3(s * NOZZLES.x, NOZZLES.y, NOZZLES.z - 0.1), NOZZLES.wide, [1, 1, 1])));
  }

  override async init() {
    const { renderer, scene } = this;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const depth = new THREE.DepthTexture(size.x, size.y, THREE.FloatType);
    this.target = new THREE.RenderTarget(size.x, size.y, { type: THREE.HalfFloatType, depthTexture: depth });
    this.cabinTarget = new THREE.RenderTarget(size.x, size.y, { type: THREE.HalfFloatType, depthBuffer: true });
    this.gas = new Gas(renderer, depth);
    const told = (what: 'plume' | 'bolt', shake: number) => (near: number, at: THREE.Vector3) => { this.kick(near * shake); this.onFront?.(what, near, v.copy(at).sub(this.camera.position).normalize().dot(v2.set(1, 0, 0).applyQuaternion(this.camera.quaternion))); };
    this.gas.fury.onPlume = told('plume', 0.7);
    this.gas.fury.onBolt = told('bolt', 0.35);
    const [assets] = await Promise.all([loadAssets(8), this.gas.init(), this.blasts.init(depth, this.gas.noise)]);
    this.assets = assets;
    this.scars = new Scars(depth, this.gas.noise);
    this.dress();
    scene.environment = this.makeEnvironment();
    this.cabin = new Cockpit(assets, this.gas.noise, scene.environment);

    const mix2 = new THREE.NodeMaterial();
    mix2.fragmentNode = texture(this.gas.full.texture);
    mix2.transparent = true; mix2.depthTest = mix2.depthWrite = false;
    mix2.blending = THREE.CustomBlending;
    mix2.blendSrc = THREE.OneFactor; mix2.blendDst = THREE.SrcAlphaFactor; mix2.blendSrcAlpha = THREE.ZeroFactor; mix2.blendDstAlpha = THREE.OneFactor;
    this.blend = new THREE.QuadMesh(mix2);

    this.buildPost();
    this.resizeTargets();
  }

  /** Swap the prototype's boxes for the real models. */
  private dress() {
    const { assets: a, gas: { noise } } = this;
    this.skins = { player: partMaterial(noise, a.metal, 2.6, 4, 0.22, 0.35), light: partMaterial(noise, a.metal, 3, 5, 0.6, 0.7), great: partMaterial(noise, a.metal, 60, 5, 0.6, 0.6) };
    this.hardware = partMaterial(noise, a.metal, 1.7);
    this.wreckMat = partMaterial(noise, a.metal, 44, 5);
    this.ship.geometry = a.player;
    this.ship.material = this.skins.player;
    Object.assign(this, { partGeo: a.parts, hullMat: this.hardware });
    this.guns = gunMaterial(noise, a.metal, 1.7);
    this.flashes = new Flashes(noise);
    this.puffs = new Puffs(noise, this.blasts.sun, this.blasts.sunCol, this.blasts.amb);
    this.wakes = new Wakes(noise, this.blasts.sunCol, this.blasts.amb);
    for (const o of [this.flashes, this.puffs, this.wakes, this.tracers]) { o.mesh.layers.set(FX); this.scene.add(o.mesh); }
    for (const m of this.mounts) { m.material = this.guns; m.scale.setScalar(0.44); m.castShadow = m.receiveShadow = true; }
    this.ship.castShadow = this.ship.receiveShadow = true;
    const small = () => partMaterial(noise, a.metal, 0.9), grit = () => new THREE.MeshStandardNodeMaterial({ color: 0x3a3733, roughness: 0.95, metalness: 0 });
    this.chunks.geometry = scrapGeometry(1);
    this.chunks.material = small();
    this.shards = new Shards([...[0, 1, 2, 3].map((k) => ({ geometry: scrapGeometry(k), make: small })), { geometry: rockGeometry(2, 3), make: grit }, { geometry: casing(), make: small }]);
    this.scene.add(this.shards.group);
    const broken = (k: 'player' | 'light' | 'great', scale: number) => brokenMaterial(this.skins[k], noise, scale, perObject('hot'));
    this.broken = { player: broken('player', 0.9), light: broken('light', 1.1), great: broken('great', 26) };
    this.plumes = new Plumes(noise);
    this.plumes.mesh.layers.set(FX);
    this.scene.add(this.plumes.mesh);
    this.skin = shieldSkin(noise);
    this.shield.material = this.skin.material;
    this.mineLook = mineBody(noise);
    this.wreckage.onSmoke = (p, vel, r, heat) => {
      this.blasts.add(p, { kind: 'puff', radius: r * (0.7 + Math.random() * 0.5), dur: 0.7, after: 1.6, vel: v.copy(vel).multiplyScalar(0.55), hot: 0.75 * heat, soot: 0.7, skip: 0.1 });
      this.embers.burst(p, 2, 9, 1.2, HOT, { vel, from: r * 0.4 });
    };
    this.chunks.castShadow = this.chunks.receiveShadow = true;

    const mat = rockMaterial(noise, this.gas.facets, a.rock);
    this.batches = LODS.map(({ detail, max: cap }, l) => Array.from({ length: ROCK_SHAPES + CLIFF_SHAPES }, (_, k) => {
      const g = rockGeometry(k, k < ROCK_SHAPES || l ? detail : 60), mesh = new THREE.InstancedMesh(g, mat, cap);
      const at = (n: number) => { const x = new THREE.InstancedBufferAttribute(new Float32Array(cap * n), n); x.setUsage(THREE.DynamicDrawUsage); return x; };
      const b = { mesh, size: at(1), seed: at(1), spin: at(4), n: 0 };
      g.setAttribute('size', b.size); g.setAttribute('seed', b.seed); g.setAttribute('spin', b.spin);
      mesh.frustumCulled = false; mesh.count = 0;
      mesh.castShadow = l < 2; mesh.receiveShadow = l < 2;
      this.scene.add(mesh);
      return b;
    }));

    this.grit = new Grit(mat);
    this.scene.add(this.grit.group);

    const s = this.sun;
    s.castShadow = true;
    s.shadow.mapSize.set(2048, 2048);
    s.shadow.bias = -0.0006; s.shadow.normalBias = 0.05;
    s.shadow.camera.near = 1; s.shadow.camera.far = 6000;
    this.csm = new CSMShadowNode(s, { cascades: 3, maxFar: 2600, mode: 'custom', lightMargin: 1700, customSplitsCallback: (_n: number, _near: number, _far: number, out: number[]) => { out.push(0.018, 0.14, 1); } } as never);
    (s.shadow as unknown as { shadowNode: unknown }).shadowNode = this.csm;
  }

  /** What metal reflects: warm ivory-amber glare on the star's side, quiet dark slate everywhere else. */
  private makeEnvironment() {
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
    const d = normalize(positionGeometry), k = d.dot(this.sunDir).mul(0.5).add(0.5);
    const cloud = texture3D(this.gas.noise, d.mul(0.23).add(0.4), 0).x;
    const cool = vec3(0.032, 0.042, 0.056), warm = vec3(1.05, 0.78, 0.54);
    mat.colorNode = mix(cool, warm, k.pow(4.8)).mul(cloud.mul(1.2).add(0.4)).add(vec3(9.5, 8.2, 6.4).mul(smoothstep(0.985, 0.998, k)));
    this.sunDir.value.set(0.16, 0.2, 1).normalize();
    const s = new THREE.Scene();
    s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 32), mat));
    return new THREE.PMREMGenerator(this.renderer).fromScene(s, 0.01, 1, 100).texture;
  }

  private buildPost() {
    const depth = texture(this.target.depthTexture!), src = texture(this.target.texture), glow = bloom(src, 0.40, 0.42, 1.55);
    this.final = new THREE.RenderPipeline(this.renderer);
    this.final.outputColorTransform = false;
    const picture = Fn(() => {
      const at = screenUV.toVar(), c = at.sub(0.5), edge = c.dot(c);
      const lens = vec2(0).toVar();
      // Nothing here runs unless a mine is actually open in view.
      If(this.lensNear.greaterThan(0), () => {
        for (let i = 0; i < 4; i++) {
          const l = this.lens.element(i) as unknown as ReturnType<typeof vec4>, d = at.sub(l.xy).mul(vec2(this.aspect, 1)).toVar(), r = length(d).max(0.0001), R = max(l.z, 0.0001);
          // Only what's further off than the mine is bent by it.
          const behind = reach(this.lensFar.element(i) as never, float(this.camera.near).div(depth.sample(at).level(float(0)).x.max(1e-7)));
          lens.addAssign(d.div(r).mul(smoothstep(R, 0, r).mul(smoothstep(0, R.mul(0.12), r)).mul(l.w)).mul(R).mul(behind).div(vec2(this.aspect, 1)));
        }
        // And it can't smear something in front of it across the hole either.
        lens.mulAssign(reach(this.lensNear, float(this.camera.near).div(depth.sample(at.sub(lens)).level(float(0)).x.max(1e-7))));
      });
      // Heat haze this close to the front is real: you're flying through its gas.
      lens.addAssign(vec2(at.y.mul(70).add(time.mul(9)).sin(), at.x.mul(60).sub(time.mul(7)).sin()).mul(this.heat.pow(4)).mul(0.0010).mul(this.fringe));
      at.subAssign(lens);
      const split = c.mul(edge).mul(this.warp).mul(this.fringe);
      const rgb = vec3(src.sample(at.sub(split)).x, src.sample(at).y, src.sample(at.add(split)).z).toVar();
      // Lightweight 5-tap Contrast-Adaptive Sharpening on HDR scene BEFORE tone-mapping so ships, planets & filaments stay tack-sharp!
      const tx = this.texel;
      const n1 = src.sample(at.add(vec2(tx.x, 0))).xyz;
      const n2 = src.sample(at.sub(vec2(tx.x, 0))).xyz;
      const n3 = src.sample(at.add(vec2(0, tx.y))).xyz;
      const n4 = src.sample(at.sub(vec2(0, tx.y))).xyz;
      const avg = n1.add(n2).add(n3).add(n4).mul(0.25);
      const detail = rgb.sub(avg);
      // Clamp sharpening gain so bright edges never ring while fine detail snaps into focus.
      rgb.addAssign(detail.clamp(vec3(-0.18), vec3(0.18)).mul(0.42));
      // Shafts: light from the blast, cut by whatever stands in front of it.
      const step = this.starAt.xy.sub(at).div(SHAFTS).mul(0.8), p = at.toVar(), shafts = vec3(0).toVar();
      const jitter = screenUV.mul(vec2(1920, 1080)).dot(vec2(0.06711056, 0.00583715)).fract().mul(52.9829189).fract();
      p.addAssign(step.mul(jitter));
      // Only when the blast is in sight: turned away from it there are none to draw.
      If(this.starAt.z.greaterThan(0.01), () => { for (let i = 0; i < SHAFTS; i++) { shafts.addAssign(src.sample(p).level(float(0)).xyz.sub(0.75).max(0).min(3).mul((1 - i / SHAFTS) ** 1.2)); p.addAssign(step); } });
      rgb.addAssign(shafts.mul(this.starAt.z.mul(0.38 / SHAFTS)));
      rgb.addAssign(glow.xyz.mul(this.glow));
      rgb.mulAssign(float(1).sub(edge.mul(0.62)));
      rgb.addAssign(vec3(0.75, 0.2, 0.05).mul(edge.pow(1.6)).mul(this.heat.pow(4)).mul(0.7));
      rgb.assign(mix(rgb, vec3(3.0, 2.5, 2.0), this.flash));
      rgb.mulAssign(this.exposure);
      // Clean cinematic contrast: deep darks with subtle atmospheric air, never milky grey and never neon-saturated.
      rgb.assign(rgb.max(0).div(0.17).pow(1.22).mul(0.17));
      rgb.addAssign(vec3(0.0008, 0.0011, 0.0016));
      return vec4(rgb, 1);
    })();
    // Grounded, cohesive film grade inspired by 01-slate / 03-planet / 04-front: restrained saturation, cool slate shadows, crisp ivory-amber lights.
    const film = renderOutput(picture);
    const graded = Fn(() => {
      const c = film.xyz.max(0).toVar(), l = c.dot(vec3(0.2126, 0.7152, 0.0722)).max(1e-4).toVar();
      const split = mix(vec3(0.94, 0.98, 1.05), vec3(1.03, 1.00, 0.95), smoothstep(0.10, 0.65, l));
      // Gently calm excessive shadow saturation while letting fire & sunlit hulls stay crisp.
      const sat = mix(vec3(l), c, smoothstep(0.02, 0.45, l).mul(0.18).add(0.78));
      return vec4(sat.mul(split).clamp(0, 1), 1);
    })();
    // Composite the native-resolution cockpit buffer cleanly AFTER world bloom/shafts/FXAA:
    // razor-sharp MFDs & A-pillars with zero chromatic aberration, zero bloom washout, and zero ghosting!
    const aa = fxaa(graded) as unknown as ReturnType<typeof vec4>;
    const cabTex = texture(this.cabinTarget.texture);
    const cabOut = renderOutput(vec4(cabTex.xyz, 1));
    const composited = Fn(() => {
      const worldRgb = aa.xyz;
      const cabA = cabTex.w.clamp(0, 1).mul(this.inCabin);
      const cabRgb = cabOut.xyz.mul(this.inCabin);
      return vec4(worldRgb.mul(float(1).sub(cabA)).add(cabRgb).clamp(0, 1), 1);
    })();
    this.final.outputNode = composited;
  }

  private readonly texel = uniform(new THREE.Vector2(1 / 1920, 1 / 1080));

  private resizeTargets() {
    if (!this.target) return;
    const s = this.renderer.getDrawingBufferSize(v2 as unknown as THREE.Vector2);
    if (this.gas.full.width === s.x && this.gas.full.height === s.y) return;
    this.target.setSize(s.x, s.y);
    this.cabinTarget.setSize(s.x, s.y);
    this.texel.value.set(1 / Math.max(1, s.x), 1 / Math.max(1, s.y));
    this.gas.resize(s.x, s.y);
    this.blasts.resize(s.x, s.y);
  }

  override load(w: World) {
    for (const s of this.ships.values()) retire(s.root);
    for (const b of this.bodies.values()) retire(b);
    for (const m of this.mines.values()) retire(m);
    this.ships.clear(); this.bodies.clear(); this.mines.clear();
    this.beams = [];
    this.fresh = true;
    this.offset.set(0, 0, 0); this.sway.set(0, 0, 0);
    this.visRoll = 0; this.visPitch = 0; this.visYaw = 0;
    if ('space' in w) this.gas.setStar((w as OpenWorld).space.starGenome);
    this.aimQuat(w, this.shipQuat);
    for (const t of this.trails) t.pts = [];
    this.ship.visible = true;
    this.shake = 0; this.stale = 0;
    this.blasts.clear(); this.wreckage.clear(); this.scars.clear();
    for (const d of this.dying) retire(d.root);
    this.dying = [];
    for (const g of this.worldMeshes.values()) retire(g);
    this.worldMeshes.clear();
    for (const g of this.cometMeshes.values()) retire(g);
    this.cometMeshes.clear();
    for (const g of this.beaconMeshes.values()) retire(g);
    this.beaconMeshes.clear();
    for (const m of this.built.values()) this.discard(m);
    this.built.clear();
    this.flash.value = 0;
  }

  override handle(e: SimEvent, w: World) {
    const E = this.embers, B = this.blasts, S = this.shards, me = w.player, near = (p: THREE.Vector3, r: number) => Math.max(0, 1 - p.distanceTo(me.pos) / r);
    switch (e.t) {
      case 'shift':
        E.shift(e.by); this.grit.shift(e.by); B.shift(e.by); S.shift(e.by); this.wreckage.shift(e.by);
        for (const x of [this.flashes, this.puffs, this.wakes, this.scars]) x.shift(e.by);
        for (const d of this.dying) d.root.position.add(e.by);
        for (const l of this.lights) l.light.position.add(e.by);
        this.stale = 0;
        return;
      case 'travel': if (e.state === 'on') { this.kick(0.8); this.burn = 1; } if (e.state === 'off') { this.kick(e.why === 'ambush' ? 1.2 : 0.5); this.stale = 0; } return;
      case 'wave': if (e.hit) { this.wave = 1; this.kick(0.5 + 0.8 * e.power); } return;
      // Whatever it has just swallowed goes up — worlds trigger an angular flash, shock-kick, and impact fireball.
      case 'taken': {
        const ow = w as OpenWorld;
        this.gas.fury.erupt(ow, e.pos, Math.max(e.radius * (e.world ? 2.4 : 1.6), ow.gap * 0.35));
        if (e.world) {
          const at = v3.copy(e.pos).sub(ow.origin);
          const dist = Math.max(e.radius, at.distanceTo(this.camera.position));
          const ang = e.radius / dist;
          this.flash.value = Math.max(this.flash.value, Math.min(0.32, ang * 1.1));
          this.kick(Math.min(1.4, 0.3 + ang * 2.6));
          if (dist < 650 * KM) {
            const toStar = v.copy(ow.star).sub(e.pos).normalize();
            const impactPt = v2.copy(at).addScaledVector(toStar, e.radius * 0.92).clone();
            const outVel = toStar.clone().negate().multiplyScalar(Math.min(1200, e.radius * 0.05));
            B.add(impactPt, { kind: 'jet', radius: Math.min(16000, e.radius * 0.34), dur: 3.6, after: 6, dir: toStar.clone().negate(), vel: outVel, hot: 1.25, soot: 1.2 });
          }
        }
        return;
      }
      // Ships arrive under power, not by magic.
      case 'spawn': case 'sector': case 'driveReady': case 'jump': return;

      // ---- Guns: propellant burning off, thrown the way the shot went ----
      case 'pulse': {
        // Twin autocannon in the prongs: one side, then the other.
        const side = Math.sign(v.subVectors(e.pos, me.pos).dot(w.right)) || 1, at = v3.set(side * 0.7, -0.02, -4.26).applyQuaternion(this.shipQuat).add(me.pos).clone();
        this.flashes.add(at, e.dir, this.inside ? 1.5 : 2.3, 0.045, 0.62, me.vel);
        this.light(at, FIRE, 46, 0.06);
        this.puffs.add(v.copy(at).addScaledVector(e.dir, 0.5), { to: 0.75, from: 0.2, life: 0.55, vel: v2.copy(me.vel).multiplyScalar(0.9).addScaledVector(e.dir, 14), pale: 0.7, thick: 0.34 });
        if (Math.random() < 0.6) E.burst(at, 3, 70, 0.22, HOT, { dir: e.dir, cone: 0.35, vel: me.vel, size: 0.035 });
        this.eject(side * 0.95, 0.12, -2.5, side, 0.11, 1);
        this.jolt.z += 0.055; this.jolt.w -= side * 0.02;
        return;
      }
      case 'flak': {
        const foe = e.owner ? w.enemies.find((x) => x.id === e.owner) : undefined, from = foe?.vel ?? me.vel, big = e.owner ? (foe?.capital ? 9 : 4.6) : 3.4;
        let at = v3.copy(e.pos).clone();
        const isLight = e.weapon === 'rotary' || e.weapon === 'repeater';
        const isSwarm = e.weapon === 'swarm';
        if (!e.owner) {
          const i = this.mountOf(w, e.pos), m = this.mountsAt[i];
          at = v3.set(m[0], m[1], m[2] - 1.05).applyQuaternion(this.shipQuat).add(me.pos).clone();
          this.knock[i] = isLight ? 0.35 : 1; this.glowing[i] = Math.min(1, this.glowing[i] + (isLight ? 0.12 : 0.34));
          this.cabin.fired(i);
          this.jolt.z += isLight ? 0.16 : 0.55; this.jolt.w += Math.sign(m[0]) * (isLight ? 0.05 : 0.16); this.sway.z += isLight ? 2.5 : 9;
          this.kick(isLight ? 0.14 : 0.5);
          for (let k = 0; k < (isLight ? 1 : 4); k++) this.eject(m[0] + Math.sign(m[0]) * 0.35, m[1], m[2] + 0.2, Math.sign(m[0]), 0.2, 0.7);
        }
        const scale = isLight ? 0.38 : isSwarm ? 0.52 : 0.78;
        this.flashes.add(at, e.dir, big * 1.45 * scale, 0.055, 0.58, from); this.flashes.add(v.copy(at).addScaledVector(e.dir, big * 0.12), e.dir, big * 0.85 * scale, 0.04, 0.48, from);
        // Vacuum gunfire: crisp flash + sparks + at most one faint fast-dissipating vapour wisp (zero thick smoke clouds blocking sight!).
        if (!isLight && e.owner) B.add(v.copy(at).addScaledVector(e.dir, big * 0.4), { kind: 'jet', radius: big * 0.55 * scale, dur: 0.16, after: 0.28, dir: e.dir, vel: v2.copy(from).addScaledVector(e.dir, 34), drag: 2.8, hot: 1.1, soot: 0.12 });
        if (!isLight) this.puffs.add(v.copy(at).addScaledVector(e.dir, big * 0.25), { to: big * scale * 0.34, from: big * 0.08, life: 0.38, vel: v2.copy(from).multiplyScalar(0.95).addScaledVector(e.dir, 26), drag: 2.8, pale: 0.65, thick: 0.16, hot: 0.35 });
        E.burst(at, isLight ? 10 : e.hot ? 38 : 22, 125, 0.32, HOT, { dir: e.dir, cone: 0.22, vel: from });
        E.burst(at, isLight ? 4 : 10, 52, 0.26, HOT, { cone: 0.9, vel: from });
        this.light(at, e.weapon === 'repeater' ? [0.75, 1.1, 1.3] : FIRE, e.owner ? 1100 : 340, 0.1);
        return;
      }
      case 'rail': {
        const foe = e.owner !== 0, out = v3.copy(e.path[1] ?? e.path[0]).sub(e.path[0]).normalize().clone(), from = foe ? w.enemies.find((x) => x.id === e.owner)?.vel ?? ZERO : me.vel;
        let at = e.path[0].clone(), big = foe ? 8 : 3.2;
        const beamKind = e.beam ?? 'rail';
        if (!foe) {
          const i = this.mountOf(w, at), m = this.mountsAt[i];
          at = v.set(m[0], m[1], m[2] - (beamKind === 'rail' ? 3.05 : 2.1)).applyQuaternion(this.shipQuat).add(me.pos).clone();
          this.knock[i] = beamKind === 'rail' ? 1.5 : 0.65; this.glowing[i] = Math.min(1, this.glowing[i] + 0.45 * e.power);
          this.cabin.fired(i);
          this.jolt.z += beamKind === 'rail' ? 0.95 : 0.32; this.jolt.w += Math.sign(m[0]) * 0.16; this.sway.z += beamKind === 'rail' ? 15 : 5;
          this.kick(beamKind === 'rail' ? 0.85 : 0.35);
        }
        const wakePath = [at, ...e.path.slice(1)];
        this.wakes.add(wakePath, foe ? 0.62 : (beamKind === 'lance' ? 0.32 : beamKind === 'arc' ? 0.18 : 0.26 + 0.24 * e.power), 0.55 + 0.45 * e.power, beamKind === 'lance' ? true : foe, beamKind === 'arc' ? 0.55 : beamKind === 'lance' ? 0.85 : 1.7);
        if (beamKind === 'arc' && wakePath.length >= 2) {
          this.ribbons.add(wakePath, wakePath.length, this.camera.position, [0.95, 2.2, 4.5], () => [0.22, 1.4]);
        } else if (beamKind === 'lance' && wakePath.length >= 2) {
          this.ribbons.add(wakePath, wakePath.length, this.camera.position, [4.2, 2.2, 0.75], () => [0.24, 1.45]);
        }
        this.flashes.add(at, out, big * (beamKind === 'rail' ? 1.8 : 1.1), 0.055, 0.55, from); this.flashes.add(at, v2.copy(out).negate(), big * 0.55, 0.04, 0.3, from);
        if (beamKind === 'rail') this.puffs.add(v.copy(at).addScaledVector(out, big * 0.3), { to: big * 0.26, from: 0.12, life: 0.42, vel: v2.copy(from).multiplyScalar(0.95).addScaledVector(out, 22), drag: 2.8, pale: 0.5, thick: 0.15, hot: 0.65 });
        E.burst(at, beamKind === 'rail' ? 32 : 16, 145, 0.3, HOT, { dir: out, cone: 0.16, vel: from });
        this.light(at, beamKind === 'lance' ? [1.6, 0.9, 0.35] : [0.7, 1.05, 1.65], foe ? 2200 : 420, 0.11);
        return;
      }
      case 'mineLaunch': {
        const out = v3.copy(w.fwd).clone(), own = e.owner === 0, from = own ? me.vel : w.enemies.find((x) => x.id === e.owner)?.vel ?? ZERO, s = own ? 0.8 : 1.2;
        for (let k = 0; k < 2; k++) this.puffs.add(e.pos, { to: s * 0.55, from: 0.18, life: 0.45, vel: v.randomDirection().multiplyScalar(6).add(from).addScaledVector(out, own ? 12 : 0), drag: 2.5, pale: 0.85, thick: 0.18 });
        E.burst(e.pos, 10, 24, 0.35, HOT, { vel: from });
        if (own) { const i = this.mountOf(w, e.pos); this.knock[i] = 0.8; this.cabin.fired(i); this.jolt.z += 0.3; this.kick(0.3); }
        return;
      }
      case 'mineArm': this.light(e.pos, FIRE, 700, 0.35); S.burst([4], e.pos, 26, { speed: -9, size: 0.3, life: 1.4, from: 16 }); return;
      case 'telegraph': if (e.kind === 'flak') E.glow(e.pos, 1.1, 0.4, [2.6, 0.7, 0.25], 1.1); return;

      // ---- Hits ----
      case 'spark': this.struck(e, w); return;
      case 'crack':
        B.add(e.pos, { radius: 3.8, dur: 0.8, after: 1.2, hot: 1.1, soot: 0.8 });
        E.burst(e.pos, 60, 62, 1.2, HOT);
        S.burst([0, 1, 2], e.pos, 8, { speed: 20, size: 0.5, hot: 0.9, life: 8 });
        this.light(e.pos, FIRE, 800, 0.35);
        return;
      case 'rip':
        // Torn off its mount: the line's pull carries everything the same way.
        B.add(e.pos, { kind: 'jet', radius: 6.5, dur: 1.1, after: 1.8, dir: e.dir, vel: v.copy(e.dir).multiplyScalar(9), hot: 1.15 });
        E.burst(e.pos, 170, 85, 1.5, HOT, { dir: e.dir, cone: 0.9 });
        S.burst([0, 1, 2, 3], e.pos, 20, { speed: 34, size: 0.8, hot: 1, dir: e.dir, cone: 1, life: 14 });
        this.light(e.pos, FIRE, 2400, 0.45);
        this.tetherSnap = 1;
        this.kick(0.6);
        return;
      case 'impact': {
        const r = Math.max(1, e.radius);
        const away = (w as OpenWorld).away(e.pos, v3).clone();
        B.add(e.pos, { kind: 'puff', radius: 3.8 * r, dur: 1.2, after: 2.6, vel: v.copy(away).multiplyScalar(18), hot: 0.65, soot: 0.85, pale: 0.45 });
        E.burst(e.pos, 75, 72, 1.1, HOT, { dir: away, cone: 0.9 });
        S.burst([0, 2, 3, 4], e.pos, 18, { speed: 34, size: 0.6 * r, hot: 0.85, dir: away, cone: 0.95, life: 11 });
        this.light(e.pos, FIRE, 900 * r, 0.25);
        return;
      }

      // ---- Blasts ----
      case 'blast': {
        const mine = e.kind === 'mine';
        B.add(e.pos, { kind: mine ? 'jet' : undefined, radius: e.radius * 1.15, dur: mine ? 1.7 : 2.4, after: 4, hot: mine ? 1.25 : 1.05, soot: mine ? 0.55 : 1 });
        B.add(e.pos, { kind: 'puff', radius: e.radius * 1.5, dur: 1.5, after: 4.5, hot: 0.5, soot: 0.35, pale: 0.6 });
        E.burst(e.pos, 420, 130, 1.7, HOT, { from: 2 });
        S.burst(mine ? [0, 2, 4, 4] : [0, 1, 2, 3], e.pos, 60, { speed: 70, size: 0.8, hot: 1, from: 3, life: 12 });
        this.light(e.pos, FIRE, 9000, 1.1);
        this.kick(1.2 * near(e.pos, 190));
        return;
      }
      case 'kill': {
        const ship = this.ships.get(e.id), made = this.built.get(e.id), quat = ship?.root.quaternion.clone() ?? new THREE.Quaternion(), great = e.enemy === 'capital';
        this.built.delete(e.id);
        if ((e.enemy === 'hulk' || great) && ship && made?.near) {
          // Something this big doesn't go all at once. It loses power, starts to roll, and burns from the inside first.
          this.ships.delete(e.id);
          this.dying.push({ root: ship.root, made, type: e.enemy, long: 1000 * made.scale, vel: e.vel.clone(), axis: new THREE.Vector3().randomDirection(), rate: great ? 0.02 : 0.1, t: 0, next: 0, end: great ? 6.5 : 1.7 });
          this.kick(0.5 * near(e.pos, great ? 1200 : 400));
        } else this.breakUp(e.enemy, made ?? null, e.pos, quat, e.vel);
        this.kick((e.enemy === 'hulk' ? 0.4 : 0.75) * near(e.pos, 170));
        return;
      }
      case 'burnt': {
        // Swallowed by the front: blown back towards you in pieces.
        const big = e.enemy === 'hulk' || e.enemy === 'capital', away = (w as OpenWorld).away(e.pos, v3).clone(), made = this.built.get(e.id) ?? null;
        this.built.delete(e.id);
        this.breakUp(e.enemy, made, e.pos, this.ships.get(e.id)?.root.quaternion.clone() ?? new THREE.Quaternion(), v2.copy(away).multiplyScalar(26).clone(), 0.5);
        E.burst(e.pos, big ? 300 : 120, 120, 1.5, HOT, { dir: away, cone: 0.8 });
        return;
      }
      case 'dead':
        this.ship.visible = false;
        this.breakUp('player', null, me.pos, this.shipQuat, me.vel);
        B.add(me.pos, { kind: 'jet', radius: 30, dur: 3.4, after: 5, vel: me.vel, wait: 0.25 });
        this.kick(1.4);
        return;

      // ---- Your ship ----
      case 'equip': E.burst(me.pos, 18, 12, 0.5, HOT, { vel: me.vel, from: 1.5 }); return;
      case 'throw': E.burst(e.pos, 14, 34, 0.4, HOT, { vel: me.vel }); this.kick(0.25); return;
      case 'tetherLatch': E.burst(e.pos, 18, 26, 0.5, HOT); return;
      case 'dash': this.kick(0.34); this.surge = 1; return;
      case 'driftKick': this.kick(0.3); this.surge = 1; return;
      case 'hurt': {
        const from = v3.copy(e.from).sub(me.pos).normalize();
        this.cabin.hit(e.hull, v.copy(from).applyQuaternion(q.copy(this.shipQuat).invert()));
        this.kick(e.cause === 'front' ? 0.5 : e.hull ? 1.2 : Math.min(0.9, 0.2 + e.amount * 0.018));
        if (!e.hull) { this.skin.hit.value.copy(from).applyQuaternion(q.copy(this.shipQuat).invert()); this.skin.age.value = 0; this.light(v.copy(me.pos).addScaledVector(from, 5), [0.7, 0.85, 1.2], 160, 0.2); return; }
        // Seen from the seat, it goes off outside the glass, not in your eyes.
        const at = v.copy(me.pos).addScaledVector(from, this.inside ? 7 : 1.6);
        B.add(at, { radius: this.inside ? 2.6 : 4.2, dur: 0.9, after: 1.4, vel: me.vel, drag: 1.2 });
        E.burst(at, 90, 60, 1.1, HOT, { vel: me.vel });
        S.burst([0, 1, 2], at, 12, { speed: 18, size: 0.5, hot: 1, vel: me.vel });
        this.light(at, FIRE, 1200, 0.4);
      }
    }
  }

  protected override charging() {}

  /** Which mount a shot left from. */
  private mountOf(w: World, p: THREE.Vector3) {
    const x = v2.subVectors(p, w.player.pos).dot(w.right);
    return this.mountsAt.reduce((k, m, i, l) => (Math.abs(m[0] - x) < Math.abs(l[k][0] - x) && Math.sign(m[0]) === Math.sign(x) ? i : k), x < 0 ? 0 : 1);
  }

  /** A spent case, thrown clear of the hull. Given in the ship's own frame. */
  private eject(x: number, y: number, z: number, side: number, size: number, hot: number) {
    v.set(x, y, z).applyQuaternion(this.shipQuat).add(this.ship.position);
    v2.set(side * (7 + Math.random() * 5), 3 + Math.random() * 4, 2 + Math.random() * 5).applyQuaternion(this.shipQuat).add(this.shipVel);
    this.shards.throw(5, v, v2, size, 3.5, 0.5 * hot, 14 + Math.random() * 16);
  }
  private readonly shipVel = new THREE.Vector3();

  /** A shell arriving. How much it does depends on what it was and what it met. */
  private struck(e: Extract<SimEvent, { t: 'spark' }>, w: World) {
    const E = this.embers, S = this.shards, foe = e.on ? w.enemies.find((x) => x.id === e.on) ?? null : null, vel = foe?.vel ?? ZERO, great = foe?.capital ? 2.6 : foe?.type === 'hulk' ? 1.5 : 1;
    if (e.by === 'rail') {
      // Twenty times the speed of sound in steel: both of them turn to vapour where they meet, and what's left comes out the far side.
      const on = v3.copy(e.dir).negate().clone(), s = e.kind === 'rock' ? 1.5 : 1;
      this.flashes.add(e.pos, e.dir, 8 * s, 0.07, 0.8, vel);
      this.blasts.add(e.pos, { kind: 'jet', radius: 6 * s, dur: 0.7, after: 1.6, dir: e.dir, vel: v.copy(vel).addScaledVector(e.dir, 10), hot: 1.25, soot: 0.8, pale: e.kind === 'rock' ? 0.9 : 0.1 });
      E.burst(e.pos, 120, 150, 0.9, HOT, { dir: e.dir, cone: 0.7, vel });
      if (e.kind === 'hull' && foe) { E.burst(v.copy(e.pos).addScaledVector(on, 3 * great), 150, 260, 0.9, HOT, { dir: on, cone: 0.28, vel }); S.burst([0, 2, 3], v, 16, { speed: 90, size: 0.45, hot: 1, dir: on, cone: 0.35, vel, life: 9 }); }
      S.burst(e.kind === 'rock' ? [4] : [0, 1, 2], e.pos, 20, { speed: 48, size: 0.6 * s, hot: 0.9, dir: e.dir, cone: 0.9, vel, life: 8 });
      this.light(e.pos, [0.95, 0.85, 0.9], 2600, 0.14);
      this.scars.add(e.pos, e.dir, 2 * great, 7 * great, 1.15, 5, foe);
      return;
    }
    const heavy = e.by === 'pellet';
    if (e.kind === 'rock') {
      this.puffs.add(e.pos, { to: heavy ? 2.6 : 2.1, from: 0.4, life: 1.5 + Math.random(), vel: v.copy(e.dir).multiplyScalar(13), drag: 2.4, pale: 1, thick: 0.75 });
      this.puffs.add(e.pos, { to: 1.1, from: 0.2, life: 0.8, vel: v.copy(e.dir).multiplyScalar(30), drag: 3, pale: 1, thick: 0.8 });
      S.burst([4], e.pos, 8, { speed: 30, size: 0.2, dir: e.dir, cone: 0.9, life: 4 });
      E.burst(e.pos, 9, 70, 0.3, HOT, { dir: e.dir, cone: 0.8 });
      this.scars.add(e.pos, e.dir, 1.1, 2.4, 0.8, 0.5, null);
    } else if (e.kind === 'shield') {
      E.burst(e.pos, 8, 60, 0.5, HOT, { dir: e.dir, cone: 1, vel: w.player.vel });
      E.glow(e.pos, 0.7, 0.06, [1.4, 1.7, 2.4], 1, w.player.vel);
    } else {
      // Sparks go two ways: a fast spray back out of the hole, and a flat ring skidding off along the plate.
      E.burst(e.pos, heavy ? 16 : 13, 95, 0.45, HOT, { dir: e.dir, cone: 0.55, vel });
      E.burst(e.pos, 7, 38, 0.85, HOT, { dir: e.dir, cone: 1.4, vel });
      E.glow(e.pos, heavy ? 1.1 : 0.8, 0.05, [3, 2.2, 1.4], 1, vel);
      if (Math.random() < 0.6) this.puffs.add(e.pos, { to: 1.1 + Math.random() * 0.8, from: 0.25, life: 0.8 + Math.random() * 0.9, vel: v.copy(e.dir).multiplyScalar(9).add(vel), drag: 1.8, pale: 0.12, thick: 0.6, hot: 0.55 });
      if (Math.random() < 0.4) S.burst([0, 2], e.pos, 2, { speed: 26, size: 0.18, dir: e.dir, cone: 0.9, life: 5, hot: 0.9, vel });
      if (foe) this.scars.add(e.pos, e.dir, (heavy ? 0.75 : 0.6) * great, 4.5 * great, 1, heavy ? 2.6 : 1.9, foe);
    }
  }

  /** Everything about a gun that isn't the shot: sliding back and returning, running hot, smoking, filling with charge. */
  private workGuns(w: World, dt: number) {
    const p = w.player;
    this.shipVel.copy(p.vel);
    p.slots.forEach((s, i) => {
      const m = this.mounts[i], at = this.mountsAt[i];
      this.knock[i] = damp(this.knock[i], 0, 9, dt);
      this.glowing[i] = damp(this.glowing[i], s && s.ammo <= 0 ? 0.75 : s ? Math.max(0, s.heat - 0.45) * 1.1 : 0, 0.7, dt);
      if (!s || p.dead) return;
      const hot = this.glowing[i];
      m.position.z += this.knock[i] * 0.42; m.position.y += this.knock[i] * 0.03;
      Object.assign(m.userData, { barrel: Math.min(1, hot * 1.15), charge: s.charge, heat: s.ammo <= 0 ? 0.9 : Math.max(0, s.heat - 0.55) * 0.5 });
      const long = s.kind === 'rail' ? 3.05 : 1, tip = v.set(at[0], at[1], at[2] - long).applyQuaternion(this.shipQuat).add(p.pos);
      if (hot > 0.3 && Math.random() < dt * 26 * hot) this.puffs.add(tip, { to: 0.5 + Math.random() * 0.45, from: 0.1, life: 0.8 + Math.random() * 0.8, vel: v2.randomDirection().multiplyScalar(1.6).addScaledVector(p.vel, 0.94), drag: 0.8, pale: 0.75, thick: 0.35 * hot });
      if (s.charge > 0) this.arcs(i, s.charge, p.vel);
    });
  }

  /** Charge that can't wait: it jumps the gap at the muzzle and crawls along the bars. */
  private arcs(i: number, k: number, vel: THREE.Vector3) {
    const at = this.mountsAt[i], n = 7, put = (z: number, y: number, x: number, out: THREE.Vector3) => out.set(at[0] + x * 0.44, at[1] + y * 0.44, at[2] + z * 0.44).applyQuaternion(this.shipQuat).add(this.ship.position);
    while (this.arcPts.length < n) this.arcPts.push(new THREE.Vector3());
    for (let j = 0, count = 1 + Math.floor(k * 3.4); j < count; j++) {
      if (Math.random() < 0.3) continue;
      const z = j ? -0.8 - Math.random() * 5.6 : -6.95, run = j ? (Math.random() - 0.5) * 1.8 : 0, wild = j ? 0.2 : 0.34;
      for (let q1 = 0; q1 < n; q1++) { const f = q1 / (n - 1), bow = Math.sin(f * Math.PI) * wild; put(z + run * f - bow * (j ? 0 : 1.2) * Math.random(), 0.5 - f + (Math.random() - 0.5) * bow, (j ? 0.35 * Math.sin(f * 3.14) * (j & 1 ? 1 : -1) : 0) + (Math.random() - 0.5) * bow * 2, this.arcPts[q1]); }
      this.ribbons.add(this.arcPts, n, this.camera.position, [1.9, 2.4, 4.6], () => [0.02 + 0.018 * k, 0.7 + Math.random() * 1.5]);
    }
    put(-6.8, 0, 0, v3);
    this.embers.glow(v3, 0.25 + k * 0.5, 0.03, [0.7, 0.9, 1.7], 0.35 + k * 0.7, vel);
    if (Math.random() < k * 0.5) this.embers.burst(v3, 2, 24, 0.35, HOT, { vel, size: 0.03 });
    if (k > 0.3) this.jolt.z += (Math.random() - 0.5) * 0.02 * k;
  }
  private readonly arcPts: THREE.Vector3[] = [];

  /** Fuel goes up, the hull comes apart round it, and every piece keeps the speed the ship had. */
  private breakUp(type: 'player' | EnemyType, made: Made | null, pos: THREE.Vector3, quat: THREE.Quaternion, vel: THREE.Vector3, fire = 1) {
    const great = type === 'capital', big = great || type === 'hulk' || type === 'warden', B = this.blasts, s = great ? 13 : type === 'hulk' ? 3 : type === 'warden' ? 1.9 : type === 'player' ? 1.25 : 1, at = new THREE.Vector3();
    const scaled = type === 'hulk' || great, pieces = type === 'player' ? this.assets.playerPieces : made?.pieces ?? [];
    if (great) {
      // The reactor first, white and total; then the hull goes from the middle outwards.
      const axis = v3.set(0, 0, 1).applyQuaternion(quat).clone(), long = 1000 * (made?.scale ?? 0.3);
      this.flash.value = Math.max(this.flash.value, 0.7 * Math.max(0, 1 - pos.distanceTo(this.ship.position) / 1400));
      for (let i = 0; i < 9; i++) { const k = (i / 8 - 0.5) * 0.86; B.add(at.copy(pos).addScaledVector(axis, k * long).addScaledVector(v.randomDirection(), 14), { kind: i % 3 === 1 ? 'jet' : undefined, radius: 60 + Math.random() * 46, dur: 4 + Math.random() * 2.5, after: 9, vel: v2.copy(vel).addScaledVector(axis, k * 40), wait: Math.abs(k) * 1.5 + Math.random() * 0.2, hot: 1.15 * fire, soot: 1.5 }); }
      B.add(pos, { kind: 'puff', radius: long * 0.75, dur: 3.2, after: 7, vel, hot: 0.6, soot: 0.25, pale: 0.6 });
    }
    B.add(pos, { radius: 15 * s, dur: big ? 5 : 2.5, after: big ? 9 : 6, vel, hot: 1.1 * fire, soot: 1.5 });
    B.add(pos, { kind: 'jet', radius: 13 * s, dur: big ? 4 : 1.9, after: big ? 7 : 4.5, vel, wait: big ? 0.12 : 0.06, hot: 1.15 * fire, soot: 1.5 });
    if (!great) for (let i = 0, n = big ? 5 : 2; i < n; i++) {
      at.copy(pos).addScaledVector(v.randomDirection(), 5.5 * s);
      B.add(at, { radius: (5 + Math.random() * 4) * s, dur: (1 + Math.random()) * (big ? 2 : 1), after: 3, vel: v2.copy(vel).addScaledVector(v, 6 * s), wait: 0.12 + Math.random() * (big ? 1.3 : 0.45) });
    }
    this.wreckage.add(pieces, this.broken[type === 'player' ? 'player' : scaled ? 'great' : 'light'], pos, quat, vel, great ? 60 : big ? 26 : 19, scaled ? made?.scale ?? 1 : 1, 1, type !== 'player');
    if (made) { made.pieces = []; this.discard(made); }
    this.embers.burst(pos, great ? 2600 : big ? 1100 : 380, great ? 210 : big ? 130 : 110, great ? 5 : big ? 3.4 : 2.2, HOT, { vel, from: 2 * s });
    this.shards.burst([0, 1, 2, 3], pos, great ? 420 : big ? 210 : 75, { speed: great ? 120 : big ? 60 : 48, size: great ? 5 : big ? 1.7 : 0.85, hot: 1, vel, from: 3 * s, life: great ? 30 : 18 });
    this.light(pos, FIRE, (great ? 400000 : big ? 22000 : 4200) * fire, great ? 5 : big ? 2.6 : 1.3);
    this.kick((great ? 2.2 : big ? 1.4 : 0.7) * Math.max(0, 1 - pos.distanceTo(this.ship.position) / (great ? 1800 : big ? 420 : 170)));
  }

  private discard(m: Made) { for (const p of m.pieces) p.geometry.dispose(); this.yard.scrap(m); }

  /** Big ships on their way out: rolling, with one compartment after another going. */
  private syncDying(dt: number) {
    this.dying = this.dying.filter((d) => {
      const k = d.long / 36, half = d.long / 2;
      d.t += dt; d.next -= dt; d.rate += dt * (k > 3 ? 0.02 : 0.16);
      d.root.position.addScaledVector(d.vel, dt);
      d.root.quaternion.premultiply(q.setFromAxisAngle(d.axis, d.rate * dt));
      d.root.traverse((o) => { if (o instanceof THREE.Mesh) { o.userData.heat = Math.min(1, d.t * 0.8); o.userData.hurt = Math.min(1, d.t); } });
      if (d.t >= d.end) { retire(d.root); this.breakUp(d.type, d.made, d.root.position.clone(), d.root.quaternion.clone(), d.vel); return false; }
      if (d.next <= 0) {
        const s = Math.min(4, k ** 0.75);
        d.next = (0.07 + Math.random() * 0.2) * (k > 3 ? 1.1 - 0.6 * (d.t / d.end) : 1);
        const side = v.set((Math.random() - 0.5) * half * 0.4, (Math.random() - 0.5) * half * 0.3, (Math.random() - 0.5) * half * 1.7).applyQuaternion(d.root.quaternion), at = side.clone().add(d.root.position), out = side.addScaledVector(v3.set(0, 0, 1).applyQuaternion(d.root.quaternion), -side.dot(v3)).normalize().clone();
        this.blasts.add(at, { kind: Math.random() < 0.5 ? 'jet' : undefined, radius: (5 + Math.random() * 7) * s, dur: (0.9 + Math.random() * 0.6) * s ** 0.5, after: 2 * s ** 0.5, vel: d.vel.clone().addScaledVector(out, 12 * s ** 0.5), dir: out });
        this.embers.burst(at, 60, 70 * s ** 0.5, 1.3 * s ** 0.5, HOT, { dir: out, cone: 0.9, vel: d.vel });
        this.shards.burst([0, 1, 2, 3], at, 9, { speed: 30 * s ** 0.5, size: 1.1 * s ** 0.7, hot: 1, dir: out, vel: d.vel });
        this.light(at.addScaledVector(out, 9 * s), FIRE, 900 * s * s, 0.35);
        this.kick(0.12 * Math.max(0, 1 - at.distanceTo(this.ship.position) / (120 * s)));
      }
      return true;
    });
  }

  /** The hull is built to order, off to one side; until it comes, there's only the light of its engines. */
  protected override makeShip(e: Enemy): ShipView {
    const root = new THREE.Group(), scaled = e.type === 'hulk' || !!e.capital, hull = new THREE.Mesh(NOTHING, this.skins[scaled ? 'great' : 'light']);
    const parts = new Map<number, THREE.Mesh>(), mounts: Mount[] = [];
    root.add(hull);
    for (const m of e.modules) {
      const out = m.out ?? (m.kind === 'core' ? null : new THREE.Vector3(m.local.x, m.local.y, 0).normalize());
      if (out && scaled) mounts.push({ kind: m.kind === 'core' || m.kind === 'plate' ? m.kind : 'gun', at: m.local.toArray(), out: out.toArray(), r: m.radius });
      if (m.kind === 'core') continue;
      const mesh = new THREE.Mesh(this.assets.parts[m.kind], m.kind === 'plate' || m.kind === 'emitter' ? this.hardware : this.guns);
      mesh.position.copy(m.local);
      mesh.scale.setScalar(m.radius / 2.4 * (m.kind === 'plate' ? 0.75 : 1));
      if (m.out && m.kind === 'plate') mesh.quaternion.setFromUnitVectors(v.set(1, 0, 0), m.out);
      root.add(mesh);
      parts.set(m.id, mesh);
    }
    root.traverse((o) => { o.castShadow = o.receiveShadow = true; o.userData = { heat: 0, flash: 0, power: 0 }; });
    hull.visible = false;
    this.scene.add(root);
    const made = this.yard.order({ foe: { type: e.type, look: e.look, capital: e.capital, mounts } });
    made.want = 1e6;
    this.built.set(e.id, made);
    return { root, parts, hull, trails: [], born: this.time - 1 };
  }

  protected override syncShips(w: World, dt: number) {
    super.syncShips(w, dt);
    for (const e of w.enemies) {
      const s = this.ships.get(e.id), made = this.built.get(e.id);
      if (!s || !made?.near) continue;
      if (!s.hull.visible) {
        s.hull.visible = true; s.hull.scale.setScalar(made.scale);
        for (let i = 0; i < made.marks.length; i += 4) s.trails.push(new Trail(new THREE.Vector3().fromArray(made.marks, i), made.marks[i + 3], [1.5, 0.62, 0.26]));
      }
      s.hull.geometry = e.pos.distanceTo(this.camera.position) > (e.capital ? 2600 : e.type === 'hulk' ? 420 : 230) ? made.away! : made.near;
      // Turrets follow you, as far as their mounts let them.
      if (e.capital) for (const m of e.modules) {
        const mesh = m.kind !== 'core' && m.kind !== 'plate' && m.kind !== 'emitter' && m.kind !== 'rail' && m.kind !== 'mine' ? s.parts.get(m.id) : undefined;
        if (!mesh) continue;
        v.subVectors(w.player.pos, m.world).normalize().applyQuaternion(q.copy(e.quat).invert());
        const up = v.dot(m.out!);
        if (up < 0.08) v.addScaledVector(m.out!, 0.08 - up).normalize();
        mesh.quaternion.slerp(q.setFromRotationMatrix(m4.lookAt(ZERO, v, m.out!)), 1 - Math.exp(-3 * dt));
      }
      if (e.guard) this.cover(w.enemies.find((o) => o.id === e.guard), e);
    }
    // Ships that are gone without a bang take their hulls with them.
    for (const [id, m] of this.built) if (!this.ships.has(id)) { this.discard(m); this.built.delete(id); }
  }

  /** The warden's hold on a friend: a thin cold line from its dish, and a shimmer where it lands. */
  private cover(from: Enemy | undefined, to: Enemy) {
    const dish = from?.modules.find((m) => m.kind === 'emitter');
    if (!dish) return;
    const a = dish.world, b = to.pos, side = v3.subVectors(b, a).cross(v2.set(0, 1, 0)).normalize().clone(), pts = Array.from({ length: 13 }, (_, i) => { const k = i / 12; return new THREE.Vector3().lerpVectors(a, b, k).addScaledVector(side, Math.sin(k * 21 - this.time * 17 + to.id) * 0.5 * Math.sin(k * Math.PI)); });
    this.ribbons.add(pts, 13, this.camera.position, [0.42, 0.75, 1.25], (f) => [0.22 + 0.1 * Math.sin(f * 40 - this.time * 30), 0.75 * (1 - to.pos.distanceTo(a) / COVER / 1.6)]);
    if (Math.random() < 0.35) this.embers.glow(v.randomDirection().multiplyScalar(to.radius * 0.9).add(b), to.radius * 0.35, 0.16, [0.4, 0.7, 1.15], 0.35, to.vel);
  }

  // ---- Places ----

  /** Only runs when something could have changed: rocks don't move, the neighbourhood does. */
  protected override syncRocks(world: World) {
    const w = world as OpenWorld;
    if ((this.stale -= 1) > 0) return;
    this.stale = w.travel === 'on' ? 4 : 14;
    for (const l of this.batches) for (const b of l) b.n = 0;
    // One place is one kind of rock, with the odd stranger in it.
    const put = (r: Rock, base: THREE.Vector3 | null, ice: boolean, kin: number) => {
      v.copy(r.pos); if (base) v.add(base);
      if (w.gapAt(v) < -r.radius * 1.5) return;
      v.sub(w.origin);
      const looks = r.radius / Math.max(1, v.distanceTo(this.camera.position) - r.radius * 0.7);
      if (looks < 0.0006) return;
      const own = (r.radius * 13.37) % 1;
      const l = looks > 0.22 ? 0 : looks > 0.02 ? 1 : 2, b = this.batches[l][r.variant];
      if (b.n >= LODS[l].max) return;
      b.mesh.setMatrixAt(b.n, m4.compose(v, r.quat, v2.setScalar(r.radius)));
      b.size.array[b.n] = r.radius; b.seed.array[b.n] = (Math.floor(own * 96) + (((own * 31) % 1 < 0.86 ? kin : Math.floor(own * 6)) + 0.5) / 6) / 97 + (ice ? 2 : 0); r.quat.toArray(b.spin.array, b.n * 4);
      b.n++;
    };
    for (const s of w.sites) if (!s.gone) for (const r of s.rocks) put(r, s.pos, s.region === 'ice', STONE[s.region][Math.abs(Math.round(s.pos.x)) % 2]);
    for (const r of w.strays) put(r, null, w.regions[0].kind === 'ice', STONE[w.regions[0].kind][0]);
    for (const l of this.batches) for (const b of l) { b.mesh.count = b.n; b.mesh.visible = b.n > 0; b.mesh.instanceMatrix.needsUpdate = b.size.needsUpdate = b.seed.needsUpdate = b.spin.needsUpdate = true; }

    const here = new Set<string>();
    for (const s of w.sites) if (!s.gone) { here.add(s.id); this.placeWreck(s, w); }
    for (const [id, list] of this.wreckMeshes) if (!here.has(id)) { for (const m of list) { retire(m); this.yard.scrap(m.userData.made as Made | undefined); } this.wreckMeshes.delete(id); }
  }

  private placeWreck(s: Site, w: OpenWorld) {
    let list = this.wreckMeshes.get(s.id);
    if (!list) {
      list = [];
      const bring = (at: THREE.Vector3, quat: THREE.Quaternion, scale: number, long: number, order: Order) => {
        const m = new THREE.Mesh(NOTHING, this.wreckMat);
        const h = Math.sin(at.x * 0.013 + at.y * 0.029 + at.z * 0.017 + long);
        const spinAxis = new THREE.Vector3(Math.cos(h * 11.3), Math.sin(h * 7.7), Math.cos(h * 5.1 + 1.2)).normalize();
        m.quaternion.copy(quat); m.scale.setScalar(scale);
        m.userData = { heat: 0, flash: 0, at, baseQuat: quat.clone(), spinAxis, long, order };
        list!.push(m);
      };
      for (const h of s.hulks) bring(h.pos, h.quat, h.length / 1000, h.length, { hull: { seed: h.ship, cls: h.cls, length: h.length, girth: h.girth, from: h.from, to: h.to, wreck: 1 } });
      if (s.scrap.length) bring(new THREE.Vector3(), new THREE.Quaternion(), 1, 700, { litter: s.scrap.length * 131 + Math.abs(Math.round(s.pos.x)) % 9973, items: s.scrap.map((o) => ({ pos: o.pos.toArray(), quat: o.quat.toArray() as [number, number, number, number], size: o.size })) });
      s.rigs.forEach((rig, i) => { const m = rigAt(s, i); bring(m.at, m.quat, m.size, 220 * m.size, { mine: Math.round(s.rocks[rig.rock].radius * 97) + rig.rock }); });
      for (const m of list) { m.visible = false; m.castShadow = m.receiveShadow = true; this.scene.add(m); }
      this.wreckMeshes.set(s.id, list);
    }
    for (const m of list) {
      const { long, order, at, baseQuat, spinAxis } = m.userData as { long: number; order: Order; at: THREE.Vector3; baseQuat: THREE.Quaternion; spinAxis: THREE.Vector3 };
      const absPos = v.copy(s.pos).add(at);
      const gap = w.gapAt(absPos);
      // Supernova pressure wave heats hull seams and tumbles wrecks outward ahead of the blast!
      const blast = THREE.MathUtils.clamp(1 - gap / 4600, 0, 1.35);
      m.userData.heat = blast > 0.01 ? blast * 1.25 : 0;
      m.position.copy(absPos).sub(w.origin);
      if (blast > 0.01) {
        const shoveDist = blast * blast * (380 + 26000 / Math.max(90, long));
        v2.copy(absPos).sub(w.star).normalize();
        m.position.addScaledVector(v2, shoveDist);
        const angle = blast * blast * (18 / Math.sqrt(Math.max(80, long)));
        m.quaternion.copy(baseQuat).premultiply(q.setFromAxisAngle(spinAxis, angle));
      } else {
        m.quaternion.copy(baseQuat);
      }
      const away = m.position.distanceTo(this.camera.position), looks = long / away;
      m.visible = looks > 0.006 && gap > -450;
      // Built the first time it's big enough to see, biggest first, and only roughly until you come closer.
      if (!m.visible) { if (looks < 0.0045 && m.userData.made) { m.geometry = NOTHING; this.yard.scrap(m.userData.made as Made); m.userData.made = undefined; } continue; }
      const made = (m.userData.made ??= this.yard.order({ ...order, rough: looks < 0.07 })) as Made;
      made.want = looks;
      if (looks > 0.07) this.yard.refine(made); else if (looks < 0.05) this.yard.roughen(made);
      if (!made.away) { m.visible = false; continue; }
      m.castShadow = away < 3200 + long;
      m.geometry = looks < 0.09 || !made.near ? made.away : made.near;
    }
  }

  private syncWorlds(w: OpenWorld) {
    let built = 0;
    for (const p of w.planets) {
      let g = this.worldMeshes.get(p);
      // Too deep in the haze to see: no need of one yet. And never two in one frame.
      if (!g && (built++ > 0 || p.pos.distanceTo(v.copy(this.camera.position).add(w.origin)) > 1950 * KM)) { built--; continue; }
      if (!g) { this.worldMeshes.set(p, (g = p.kind === 'giant' ? this.makeGiant(p) : this.makeMoon(p))); this.scene.add(g); }
      g.position.copy(p.pos).sub(w.origin);
      // 100% TRUE astronomical light direction from the dying star/supernova — planets, rings, shadows, and sky share ONE real light source!
      const trueStar = (g.userData.star as THREE.Vector3).copy(w.star).sub(p.pos).normalize();
      (g.userData.sun as THREE.Vector3).copy(trueStar);
      // Clean physically grounded engulfment: scorch heats the star-facing atmosphere, engulf chars the swept crust as the real volumetric supernova wall passes over it.
      const gap = w.gapAt(p.pos);
      const scorch = THREE.MathUtils.clamp(1 - gap / (p.radius * 4.5), 0, 1.2);
      const engulf = THREE.MathUtils.clamp(1 - smooth(-p.radius * 1.1, p.radius * 1.4, gap), 0, 1);
      (g.userData.scorch as { value: number }).value = scorch;
      (g.userData.engulf as { value: number }).value = engulf;
      const awayStar = v2.copy(trueStar).negate();
      const umbra = g.userData.umbra as THREE.Mesh | undefined;
      if (umbra) umbra.quaternion.setFromUnitVectors(v.set(0, 0, 1), awayStar);
      // Spawn crisp incandescent ember streams peeling off the racing shock-ring rim!
      if (scorch > 0.25 && g.position.length() < p.radius * 8) {
        const rate = engulf > 0.05 ? 0.55 : 0.18;
        if (Math.random() < rate) {
          const ringCos = 1.15 - engulf * 2.35;
          const randDir = v.randomDirection();
          const curCos = randDir.dot(trueStar);
          randDir.addScaledVector(trueStar, THREE.MathUtils.clamp(ringCos, -0.92, 0.92) - curCos).normalize();
          const limbPt = randDir.multiplyScalar(p.radius * 1.03).add(g.position);
          const vel = v3.copy(awayStar).multiplyScalar(p.radius * (0.14 + engulf * 0.22));
          const sz = Math.min(120, p.radius * 0.0020);
          this.embers.spawn(limbPt.x, limbPt.y, limbPt.z, vel.x, vel.y, vel.z, 2.2, [3.4, 2.0, 0.9], 0.95, sz, 0.015, 0.05);
        }
      }
      const looks = p.radius / g.position.distanceTo(this.camera.position);
      const hidden = smooth(1350 * KM, 1900 * KM, g.position.distanceTo(this.camera.position));
      const fadeOut = smooth(-p.radius * 1.85, -p.radius * 0.95, gap);
      g.visible = looks > 0.006 && hidden < 1 && fadeOut > 0.01;
      const effHidden = 1 - (1 - hidden) * fadeOut;
      // Keep intact planets strictly opaque (transparent = false, depthWrite = true) so hardware Z-buffering NEVER slices worlds!
      for (const o of g.children) {
        if (!(o instanceof THREE.Mesh)) continue;
        o.userData.hidden = effHidden;
        if (o.userData.solid) {
          const mat = o.material as THREE.Material;
          const wantTrans = effHidden > 0.005;
          if (mat.transparent !== wantTrans) { mat.transparent = wantTrans; mat.needsUpdate = true; }
          mat.depthWrite = !wantTrans;
        }
      }
      if (g.userData.bits) (g.userData.bits as THREE.Object3D).visible = looks > 0.035;
    }
    // Kept well past the point of use, so flying to and fro across a border doesn't make them twice.
    for (const [p, g] of this.worldMeshes) if (!w.planets.includes(p)) { g.visible = false; if (this.worldMeshes.size > 16) { retire(g); this.worldMeshes.delete(p); } }
    this.syncPhenomena(w);
    this.syncRingBoulders(w);
  }

  /** Real 3D physical ice & silicate boulders streamed right inside the nearest ringed planet's tilted equatorial plane! */
  private ringBoulders: THREE.InstancedMesh | null = null;
  private syncRingBoulders(w: OpenWorld) {
    const absCam = v.copy(this.camera.position).add(w.origin);
    let near: Planet | null = null, bestD = Infinity;
    for (const p of w.planets) {
      if (!p.ring || p.gone) continue;
      const d = p.pos.distanceTo(absCam);
      if (d < p.radius * 3.8 && d < bestD) { bestD = d; near = p; }
    }
    if (!near) { if (this.ringBoulders) this.ringBoulders.visible = false; return; }
    const COUNT = 260;
    if (!this.ringBoulders) {
      const chip = this.chip.clone();
      const sizes = new Float32Array(COUNT), seeds = new Float32Array(COUNT), spins = new Float32Array(COUNT * 4);
      for (let i = 0; i < COUNT; i++) {
        sizes[i] = 1.2 + Math.pow((i * 0.6180339) % 1, 2.4) * 14.0;
        seeds[i] = (i * 0.381966) % 1;
        q.setFromEuler(new THREE.Euler(i * 1.3, i * 2.1, i * 0.7)).toArray(spins, i * 4);
      }
      chip.setAttribute('size', new THREE.InstancedBufferAttribute(sizes, 1));
      chip.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 1));
      chip.setAttribute('spin', new THREE.InstancedBufferAttribute(spins, 4));
      this.ringBoulders = new THREE.InstancedMesh(chip, this.batches[0][1].mesh.material, COUNT);
      this.ringBoulders.frustumCulled = false;
      this.scene.add(this.ringBoulders);
    }
    this.ringBoulders.visible = true;
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(near.tilt[0], near.tilt[1], near.tilt[2]));
    const un = tilt.clone().invert();
    const relCam = v2.copy(absCam).sub(near.pos).applyQuaternion(un);
    const camR = Math.hypot(relCam.x, relCam.z);
    const camAng = Math.atan2(relCam.z, relCam.x);
    const inner = near.radius * 1.24, outer = near.radius * 2.46;
    const bandR = THREE.MathUtils.clamp(camR, inner + 350, outer - 350);
    const pRel = v3.copy(near.pos).sub(w.origin);
    for (let i = 0; i < COUNT; i++) {
      // Deterministic icy ring boulders populating the local ring plane around the pilot!
      const h1 = ((Math.sin(i * 127.1 + near.seed) * 43758.5453) % 1 + 1) % 1;
      const h2 = ((Math.sin(i * 269.5 + near.seed * 1.7) * 43758.5453) % 1 + 1) % 1;
      const h3 = ((Math.sin(i * 419.2 + near.seed * 0.3) * 43758.5453) % 1 + 1) % 1;
      const dr = (h1 - 0.5) * 4600;
      const rPos = THREE.MathUtils.clamp(bandR + dr, inner, outer);
      const dAng = (h2 - 0.5) * (5200 / Math.max(1000, rPos));
      const a = camAng + dAng;
      const yOff = (h3 - 0.5) * 260;
      const sz = 1.6 + Math.pow(h1 * h2, 1.8) * 22;
      v.set(Math.cos(a) * rPos, yOff, Math.sin(a) * rPos).applyQuaternion(tilt).add(pRel);
      q.setFromEuler(new THREE.Euler(h1 * 6.28, h2 * 6.28, h3 * 6.28));
      this.ringBoulders.setMatrixAt(i, m4.compose(v, q, v2.setScalar(sz)));
    }
    this.ringBoulders.instanceMatrix.needsUpdate = true;
  }

  /** Tapered volumetric cone with narrow apex at z=0 (origin) fanning smoothly outward to z=1! */
  private readonly tailGeo = (() => {
    const g = new THREE.ConeGeometry(1, 1, 40, 1, true);
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0, 0.5);
    return g;
  })();

  /** Render grounded physical comets (normal-lit icy nucleus + subtle soft coma + gossamer translucent tails), pulsar beacons, and the Forge-built Heliopause Escape Gate megastructure. */
  private syncPhenomena(w: OpenWorld) {
    for (const cm of w.comets) {
      let g = this.cometMeshes.get(cm);
      if (!g) {
        g = new THREE.Group();
        const nucMat = new THREE.MeshBasicNodeMaterial();
        const nn = normalize(positionGeometry);
        const grit = texture3D(this.gas.noise, nn.mul(3.4), 0);
        const fac = texture3D(this.gas.facets, nn.mul(4.5), 0);
        const relief = normalize(normalGeometry.add(fac.xyz.sub(0.5).mul(0.55)));
        const toStar = normalize(cm.pos.clone().sub(w.star).negate());
        const sunL = smoothstep(-0.08, 0.72, dot(relief, toStar));
        const spec = dot(relief, toStar).clamp(0, 1).pow(12.0).mul(0.28);
        const iceCol = mix(vec3(0.16, 0.17, 0.19), vec3(0.58, 0.62, 0.68), grit.x);
        // Sunlit ice face with dark craggy shadowed hemisphere & faint blue starlight bounce!
        nucMat.colorNode = iceCol.mul(sunL.mul(0.95).add(0.025)).add(vec3(0.75, 0.88, 1.0).mul(spec));
        const nuc = new THREE.Mesh(this.chip, nucMat);
        nuc.scale.setScalar(cm.radius);
        // Subtle soft volumetric sublimation coma — fades gently with no hard spherical bubble edge!
        const comaMat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide });
        const comaRim = normalize(cameraPosition.sub(positionWorld)).dot(normalWorld).abs().pow(5.5);
        comaMat.colorNode = vec3(0.45, 0.72, 0.96).mul(comaRim).mul(0.26);
        const coma = new THREE.Mesh(this.globe, comaMat);
        coma.scale.setScalar(cm.radius * 2.1);
        const makeTail = (col: [number, number, number], width: number, len: number, gain: number) => {
          const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
          const distFrac = float(1).sub(uv().y); // 0 at nucleus -> 1 at tail end
          const ndv = normalize(cameraPosition.sub(positionWorld)).dot(normalWorld).abs();
          const softEdge = ndv.pow(4.6); // Ultra-feathered volumetric edge — zero hard geometric cone lines!
          const wisp = texture3D(this.gas.noise, vec3(uv().x.mul(2.4), distFrac.mul(2.2).sub(time.mul(0.04)), float((cm.seed % 17) * 0.11)), 0);
          const streaks = wisp.z.mul(0.6).add(wisp.y.mul(0.4)).pow(1.6).mul(1.15).add(0.12);
          const fade = smoothstep(0.0, 0.16, distFrac).mul(smoothstep(1.0, 0.08, distFrac).pow(1.85));
          mat.colorNode = vec3(col[0], col[1], col[2]).mul(softEdge).mul(fade).mul(streaks).mul(gain);
          const m = new THREE.Mesh(this.tailGeo, mat);
          m.scale.set(width, width, len);
          m.frustumCulled = false; m.renderOrder = 2;
          return m;
        };
        // Delicate translucent space-dust & ionized-gas plumes (never opaque spotlight beams!)
        const ionTail = makeTail([0.38, 0.72, 1.15], cm.radius * 2.8, cm.tailLen, 0.21);
        const dustTail = makeTail([0.82, 0.68, 0.52], cm.radius * 6.2, cm.tailLen * 0.78, 0.13);
        const awayStar = cm.pos.clone().sub(w.star).normalize();
        ionTail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), awayStar);
        const dustDir = awayStar.clone().multiplyScalar(0.80).addScaledVector(cm.velDir, -0.38).normalize();
        dustTail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dustDir);
        g.add(nuc, coma, ionTail, dustTail);
        this.scene.add(g);
        this.cometMeshes.set(cm, g);
      }
      g.position.copy(cm.pos).sub(w.origin);
      g.visible = !cm.gone && g.position.length() < 2200 * KM;
    }
    for (const [cm, g] of this.cometMeshes) if (!w.comets.includes(cm)) g.visible = false;

    for (const bc of w.beacons) {
      let g = this.beaconMeshes.get(bc);
      if (!g) {
        g = new THREE.Group();
        const core = new THREE.Mesh(this.globe, new THREE.MeshBasicNodeMaterial({ color: 0xd8f4ff }));
        core.scale.setScalar(14);
        const haloMat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide });
        haloMat.colorNode = vec3(0.45, 0.85, 1.35).mul(normalize(cameraPosition.sub(positionWorld)).dot(normalWorld).abs().pow(4.2)).mul(0.55);
        const halo = new THREE.Mesh(this.globe, haloMat); halo.scale.setScalar(56);
        const beamMat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
        const distFrac = float(1).sub(uv().y);
        const ndv = normalize(cameraPosition.sub(positionWorld)).dot(normalWorld).abs();
        const pulse = texture3D(this.gas.noise, vec3(uv().x.mul(2.0), distFrac.mul(4.0).sub(time.mul(0.65)), 0.3), 0).z;
        const fade = smoothstep(0.0, 0.04, distFrac).mul(smoothstep(1.0, 0.06, distFrac).pow(1.6));
        beamMat.colorNode = vec3(0.38, 0.78, 1.38).mul(ndv.pow(4.0)).mul(fade).mul(pulse.mul(0.75).add(0.45)).mul(0.38);
        const b1 = new THREE.Mesh(this.tailGeo, beamMat); b1.scale.set(145, 145, bc.reach); b1.frustumCulled = false;
        const b2 = new THREE.Mesh(this.tailGeo, beamMat); b2.scale.set(145, 145, bc.reach); b2.rotation.y = Math.PI; b2.frustumCulled = false;
        const spinGrp = new THREE.Group();
        spinGrp.add(b1, b2);
        g.userData.spin = spinGrp;
        g.add(core, halo, spinGrp);
        this.scene.add(g);
        this.beaconMeshes.set(bc, g);
      }
      g.position.copy(bc.pos).sub(w.origin);
      g.visible = !bc.gone && g.position.length() < 450 * KM;
      if (g.visible) {
        const ref = Math.abs(bc.axis.y) > 0.9 ? v.set(1, 0, 0) : v.set(0, 1, 0);
        const u = v2.crossVectors(ref, bc.axis).normalize();
        const vv = v3.crossVectors(bc.axis, u);
        const ang = bc.phase + w.time * bc.rate;
        const dir = u.multiplyScalar(Math.cos(ang)).addScaledVector(vv, Math.sin(ang)).normalize();
        (g.userData.spin as THREE.Group).quaternion.setFromUnitVectors(v.set(0, 0, 1), dir);
      }
    }
    for (const [bc, g] of this.beaconMeshes) if (!w.beacons.includes(bc)) g.visible = false;
    // Forge-built Monumental 12-Pylon Heliopause Escape Gate Megastructure (real industrial trusses, armor blocks, & subtle warp-horizon shimmer — ZERO toy donuts!)
    if (!this.escapeGateMesh) {
      this.escapeGateMesh = this.makeEscapeGate(w.space.escapeGate.radius, w.star);
      this.scene.add(this.escapeGateMesh);
    }
    this.escapeGateMesh.position.copy(w.space.escapeGate.pos).sub(w.origin);
    this.escapeGateMesh.visible = this.escapeGateMesh.position.length() < 2600 * KM;
    if (this.escapeGateMesh.visible) {
      (this.escapeGateMesh.userData.spinRing as THREE.Object3D).rotation.z = w.time * 0.18;
    }
  }
  private escapeGateMesh: THREE.Group | null = null;

  /** Build a genuine forged industrial megastructure for the Heliopause Escape Gate! */
  private makeEscapeGate(R: number, star: THREE.Vector3): THREE.Group {
    const eg = new THREE.Group();
    const f = new Forge(701);
    const hull = { c: [0.068, 0.074, 0.084] as [number, number, number], metal: 0.78, rough: 0.52, layer: 1 };
    const dark = { c: [0.032, 0.035, 0.040] as [number, number, number], metal: 0.82, rough: 0.60, layer: 0 };
    const acc = { c: [0.16, 0.13, 0.09] as [number, number, number], metal: 0.45, rough: 0.58, layer: 6 };
    const iceLamp = { c: [0.35, 0.82, 1.15] as [number, number, number], metal: 0, rough: 0.4, layer: 3, glow: 1 };
    const amberLamp = { c: [0.95, 0.48, 0.12] as [number, number, number], metal: 0, rough: 0.4, layer: 3, glow: 1 };
    const N = 12;
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
      const p0 = vec(Math.cos(a0) * R, Math.sin(a0) * R, 0);
      const p1 = vec(Math.cos(a1) * R, Math.sin(a1) * R, 0);
      // Heavy outer box-girder truss connecting adjacent pylons
      f.truss(p0.clone().setZ(-14), p1.clone().setZ(-14), 8.5, dark, { bar: 1.4 });
      f.truss(p0.clone().setZ(14), p1.clone().setZ(14), 8.5, dark, { bar: 1.4 });
      const major = i % 3 === 0;
      const rot = new THREE.Quaternion().setFromAxisAngle(vec(0, 0, 1), a0);
      f.at(p0, rot, () => {
        // Armored radial pylon housing + inner field-projector claw + outer radiator fin
        f.box(vec(major ? 14 : 6, 0, 0), vec(major ? 46 : 24, major ? 28 : 18, major ? 52 : 34), major ? hull : dark, 1.4);
        f.box(vec(-16, 0, 0), vec(18, 12, 22), acc, 0.9);
        f.box(vec(-26, 0, 0), vec(4, 5, 16), iceLamp, 0.3);
        f.box(vec(major ? 38 : 20, 0, major ? 22 : 14), vec(4, 4, 4), amberLamp, 0.2);
        if (major) {
          f.truss(vec(36, 0, 0), vec(92, 0, 0), 9, dark, { bar: 1.2 });
          f.box(vec(96, 0, 0), vec(14, 34, 24), hull, 1.0);
        }
      });
    }
    const frameMesh = new THREE.Mesh(toGeometry(f.done()), this.hardware);
    frameMesh.castShadow = frameMesh.receiveShadow = true;
    eg.add(frameMesh);

    // Subtle counter-rotating inner stabilization vane ring
    const sf = new Forge(709);
    const rIn = R * 0.86;
    for (let i = 0; i < 24; i++) {
      const a0 = (i / 24) * Math.PI * 2, a1 = ((i + 1) / 24) * Math.PI * 2;
      sf.tube(vec(Math.cos(a0) * rIn, Math.sin(a0) * rIn, 0), vec(Math.cos(a1) * rIn, Math.sin(a1) * rIn, 0), 2.4, 2.4, 8, dark);
      if (i % 4 === 0) sf.box(vec(Math.cos(a0) * (rIn - 5), Math.sin(a0) * (rIn - 5), 0), vec(6, 6, 10), iceLamp, 0.4);
    }
    const spinRing = new THREE.Mesh(toGeometry(sf.done()), this.hardware);
    eg.add(spinRing);
    eg.userData.spinRing = spinRing;

    // Ultra-subtle translucent fold-field rim shimmer (open deep space & stars visible straight through the center — NO opaque blue disc!)
    const fieldMat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const uvPos = uv().mul(2).sub(1), rad = length(uvPos);
    const rimArc = smoothstep(0.80, 0.97, rad).mul(smoothstep(1.0, 0.97, rad));
    const swirlN = texture3D(this.gas.noise, vec3(uvPos.mul(2.8), time.mul(0.06)), 0).z;
    fieldMat.colorNode = vec3(0.28, 0.68, 1.05).mul(rimArc.mul(0.26).add(swirlN.pow(4.2).mul(0.04).mul(smoothstep(1.0, 0.45, rad))));
    const portal = new THREE.Mesh(new THREE.CircleGeometry(R * 0.85, 72), fieldMat);
    portal.renderOrder = 2;
    eg.add(portal);

    const away = star.clone().negate().normalize();
    eg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), away);
    return eg;
  }

  private readonly globe = new THREE.SphereGeometry(1, 128, 96);
  private readonly chip = rockGeometry(1, 4);
  private readonly umbraGeo = (() => {
    const g = new THREE.CylinderGeometry(0.76, 0.99, 6.8, 56, 1, true);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 3.4);
    return g;
  })();

  /** Soft volumetric dark eclipse umbra shadow behind a planet — zero hard silhouette lines! */
  private makeUmbra(p: Planet, scorch: THREE.Node<'float'>, engulf: THREE.Node<'float'>): THREE.Mesh {
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.NormalBlending, depthWrite: false, side: THREE.DoubleSide });
    const along = uv().y; // 0 at planet limb, 1 at far end 6.8*R downwind
    const ndv = normalize(cameraPosition.sub(positionWorld)).dot(normalWorld).abs();
    const nearFade = smoothstep(0.0, float(p.radius * 0.5), length(cameraPosition.sub(positionWorld)));
    const axial = smoothstep(0.0, 0.14, along).mul(smoothstep(1.0, 0.18, along));
    // Soft feathered silhouette: reaches 0.0 cleanly at the cylinder rim so no straight wireframe lines EVER appear!
    const softEdge = smoothstep(0.0, 0.42, ndv).pow(1.35);
    const shadowDark = vec3(0.006, 0.008, 0.013);
    const alive = float(1).sub(engulf.mul(0.92)).mul(float(1).sub(perObject('hidden'))).mul(nearFade);
    mat.colorNode = shadowDark;
    mat.opacityNode = axial.mul(softEdge.mul(scorch.mul(0.26).add(0.28))).clamp(0, 0.65).mul(alive);
    const mesh = new THREE.Mesh(this.umbraGeo, mat);
    mesh.scale.setScalar(p.radius);
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    mesh.userData = { hidden: 0 };
    return mesh;
  }

  private makeGiant(p: Planet): THREE.Group {
    const g = new THREE.Group(), sun = uniform(new THREE.Vector3(0, 0, 1)), star = uniform(new THREE.Vector3(0, 0, 1)), scorch = uniform(0), engulf = uniform(0), { noise, facets } = this.gas;
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.tilt[0], p.tilt[1], p.tilt[2])), un = tilt.clone().invert();
    g.userData.sun = sun.value; g.userData.star = star.value; g.userData.scorch = scorch; g.userData.engulf = engulf;
    const arch = p.archetype;
    const solid = arch === 'molten' || arch === 'barren' || arch === 'terrestrial';
    const k = float((p.seed % 97) / 97), mat = new THREE.MeshBasicNodeMaterial(), n = normalize(positionGeometry);
    const swirl = texture3D(noise, n.mul(vec3(1.15, 2.7, 1.15)).add(k), 0);
    const mid = texture3D(noise, n.mul(vec3(2.9, 7.4, 2.9)).add(swirl.xyz.mul(0.36)).add(k.add(0.4)), 0);
    const fine = texture3D(noise, n.mul(vec3(7.8, 19.5, 7.8)).add(mid.xyz.mul(0.22)).add(k.add(0.71)), 0);
    const warp = swirl.xyz.sub(0.5).mul(0.28);
    const macroFac = texture3D(facets, n.mul(1.25).add(warp).add(k), 0);
    const microFac = texture3D(facets, n.mul(5.2).add(k.add(0.29)), 0);
    const lat = n.y.add(swirl.y.sub(0.5).mul(0.095)).add(mid.y.sub(0.5).mul(0.042)).add(fine.y.sub(0.5).mul(0.016));
    const band = texture3D(noise, vec3(0.31, lat.mul(1.85).add(k), 0.17), 0), thin = texture3D(noise, vec3(0.61, lat.mul(6.4).add(k), 0.47), 0);
    // Rich Cassini / Hubble astronomical palettes (warm Saturnian ochre/cream, Jovian sienna, Neptune cobalt, terrestrial slate-ocean!)
    const look = arch === 'iceGiant'
      ? [[0.14, 0.28, 0.48], [0.46, 0.66, 0.82], [0.22, 0.42, 0.62]]
      : arch === 'molten'
      ? [[0.08, 0.075, 0.08], [0.22, 0.19, 0.17], [0.30, 0.22, 0.16]]
      : arch === 'barren'
      ? [[0.19, 0.17, 0.155], [0.48, 0.43, 0.37], [0.32, 0.25, 0.19]]
      : arch === 'terrestrial'
      ? [[0.09, 0.16, 0.25], [0.42, 0.36, 0.27], [0.26, 0.30, 0.24]]
      : WORLDS[p.seed % WORLDS.length];
    const [dark, pale, third] = look.map((c) => vec3(c[0], c[1], c[2]));
    const polar = smoothstep(0.65, 0.98, n.y.abs());
    const gas = mix(mix(mix(dark, pale, smoothstep(0.20, 0.78, band.y)), third, smoothstep(0.42, 0.84, thin.x).mul(0.68)), dark.mul(0.65).add(vec3(0.04, 0.06, 0.09)), polar.mul(0.55))
      .mul(mid.x.mul(0.36).add(0.76)).mul(fine.z.mul(0.24).add(0.86));
    const land = texture3D(noise, n.mul(0.52).add(k), 0), rough = texture3D(noise, n.mul(2.1).add(k), 0), high = land.x.mul(0.56).add(rough.x.mul(0.32)).add(fine.x.mul(0.14));
    const ground = mix(mix(dark.mul(0.62), dark, smoothstep(0.36, 0.50, high)), pale.mul(0.96), smoothstep(0.50, 0.68, high)).mul(rough.w.mul(0.55).add(0.64)).mul(fine.w.mul(0.35).add(0.78));
    const cover = arch === 'terrestrial'
      ? smoothstep(0.54, 0.78, texture3D(noise, n.mul(vec3(0.65, 1.0, 0.65)).add(k.add(0.23)), 0).z.mul(0.55).add(rough.y.mul(0.25)).add(fine.z.mul(0.28)))
      : float(0);
    const base = solid ? mix(ground, vec3(0.84, 0.85, 0.86), cover.mul(0.78)) : gas;
    const surfN = solid ? normalize(n.add(microFac.xyz.sub(0.5).mul(0.34)).add(macroFac.xyz.sub(0.5).mul(0.22))) : n;
    const turned = uniform(new THREE.Vector3()).onRenderUpdate(() => v3.copy(sun.value).applyQuaternion(un).clone() as never);
    const starLocal = uniform(new THREE.Vector3()).onRenderUpdate(() => v3.copy(star.value).applyQuaternion(un).clone() as never);
    const inner = 1.24 + (p.seed % 11) * 0.016, outer = Math.min(2.46, inner + 0.82 + (p.seed % 13) * 0.032);
    // ---- True Concentric Saturnian Ring Shadow Cast Directly Onto the Planet's Clouds! ----
    let ringShadow: THREE.Node<'float'> = float(1);
    if (p.ring) {
      const ty = turned.y.abs().max(0.012);
      const tHit = n.y.negate().div(turned.y.sign().mul(ty));
      const hitPos = n.add(turned.mul(tHit));
      const rHit = length(hitPos.xz);
      const hitBand = smoothstep(inner, inner + 0.04, rHit).mul(smoothstep(outer, outer - 0.08, rHit));
      const hitGap = smoothstep(0.014, 0.048, rHit.sub(inner + (outer - inner) * 0.58).abs());
      const hitCRing = mix(float(0.28), float(0.86), smoothstep(inner + 0.14, inner + 0.36, rHit));
      const onLitSide = smoothstep(0.0, 0.06, tHit);
      ringShadow = float(1).sub(hitBand.mul(hitGap.mul(0.88).add(0.12)).mul(hitCRing).mul(onLitSide).mul(0.86));
    }
    const to = dot(surfN, turned);
    const day = smoothstep(-0.04, 0.72, to).pow(1.18).mul(ringShadow);
    const dusk = smoothstep(-0.08, 0.04, to).mul(smoothstep(0.28, 0.02, to)).mul(ringShadow);
    const sunTint = vec3(1.06, 0.98, 0.88);
    const rich = base.pow(1.22).mul(1.24);
    const night = rich.mul(vec3(0.016, 0.020, 0.028));
    // Tidally baked molten worlds: deep dark volcanic basalt with SPARSE connected tectonic rift valleys (ZERO polka dots!)
    const rift = smoothstep(0.042, 0.0, macroFac.w).mul(smoothstep(0.32, 0.68, land.x));
    const magmaFissure = arch === 'molten' ? rift.mul(vec3(1.65, 0.42, 0.08)).mul(smoothstep(-0.35, 0.75, dot(n, starLocal)).mul(0.75).add(0.25)) : vec3(0);

    // ---- Grounded Physical Engulfment: organic thermal limb heating + scorched crust as real volumetric gas sweeps over it ----
    const starCos = dot(n, starLocal);
    const frontCos = mix(float(1.12), float(-1.18), engulf);
    const waveWobble = swirl.x.sub(0.5).mul(0.14).add(mid.y.sub(0.5).mul(0.06));
    const dist = starCos.add(waveWobble).sub(frontCos);
    const shockLip = dist.div(0.075).mul(dist.div(0.075)).negate().exp().mul(smoothstep(0.02, 0.18, engulf));
    const swept = smoothstep(-0.05, 0.14, dist).mul(smoothstep(0.02, 0.16, engulf));
    const afterglow = dist.max(0).mul(-3.2).exp();

    const faceStar = smoothstep(0.05, 0.92, starCos);
    const precursor = vec3(1.5, 0.68, 0.24).mul(faceStar.pow(2.4)).mul(smoothstep(0.22, 0.95, scorch)).mul(0.26);
    const plasmaWake = smoothstep(0.26, 0.86, mid.z.mul(0.55).add(band.y.mul(0.45)));
    const gasIgnite = mix(vec3(0.18, 0.05, 0.018), vec3(1.75, 0.88, 0.34), afterglow.mul(0.7).add(plasmaWake.mul(0.25))).mul(swept);
    const rockLava = smoothstep(0.06, 0.0, macroFac.w).clamp(0, 1);
    const rockIgnite = mix(vec3(0.025, 0.018, 0.016), vec3(2.0, 0.82, 0.22), rockLava.mul(0.68).add(afterglow.mul(0.35)).clamp(0, 1)).mul(swept);
    const shockFire = vec3(2.6, 1.65, 0.82).mul(shockLip).mul(mid.z.mul(0.45).add(0.65)).mul(0.62);
    const untouched = rich.mul(sunTint).mul(day.mul(0.84)).add(night).add(magmaFissure).add(vec3(0.82, 0.36, 0.14).mul(dusk).mul(0.24));
    const rayCol = arch === 'iceGiant' ? vec3(0.45, 0.72, 0.96) : arch === 'terrestrial' ? vec3(0.42, 0.68, 0.98) : vec3(0.76, 0.68, 0.56);
    const rimCol = mix(rayCol, vec3(2.2, 1.3, 0.62), smoothstep(0.20, 0.90, scorch));
    const rimLight = rimCol.mul(limb(4.2)).mul(day.mul(0.85).add(0.08).add(faceStar.mul(scorch).mul(0.5)).clamp(0, 1.3)).mul(solid && arch !== 'terrestrial' ? 0.22 : 0.42);
    mat.colorNode = mix(untouched, solid ? rockIgnite : gasIgnite, swept.mul(0.86)).add(precursor).add(shockFire).add(rimLight);
    const seen = float(1).sub(perObject('hidden'));
    mat.transparent = false; mat.opacityNode = seen;
    const ball = new THREE.Mesh(this.globe, mat);
    ball.userData = { solid: true, hidden: 0 };
    ball.quaternion.copy(tilt); ball.scale.set(1, solid ? 0.99 : 0.94, 1).multiplyScalar(p.radius);
    g.userData.ball = ball;
    const air = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide });
    const lip = normalize(cameraPosition.sub(positionWorld)).dot(normalWorld).abs();
    const normalGlow = rayCol.mul(smoothstep(0, 0.34, lip).pow(2.8)).mul(smoothstep(-0.18, 0.55, to)).mul(solid && arch !== 'terrestrial' ? 0.10 : 0.36);
    const bowGlow = vec3(2.4, 1.35, 0.58).mul(smoothstep(0, 0.48, lip).pow(2.6)).mul(smoothstep(-0.1, 0.80, starCos)).mul(smoothstep(0.18, 0.95, scorch)).mul(0.85);
    air.colorNode = normalGlow.add(bowGlow).mul(seen).mul(float(1).sub(engulf.mul(0.75)));
    const shell = new THREE.Mesh(this.globe, air);
    shell.quaternion.copy(tilt); shell.scale.set(1, solid ? 0.99 : 0.94, 1).multiplyScalar(p.radius * 1.032);
    g.add(shell);
    const umbra = this.makeUmbra(p, scorch, engulf);
    g.add(umbra); g.userData.umbra = umbra;

    // ---- Photorealistic Translucent Particulate Ice/Dust Rings (Zero Plastic Vinyl Look!) ----
    const ringMat = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false });
    const at = positionGeometry.xy.div(p.radius), r = length(at);
    const g1 = texture3D(noise, vec3(r.mul(4.5), k, 0.2), 0).x;
    const g2 = texture3D(noise, vec3(r.mul(19.0), 0.6, k), 0).y;
    const g3 = texture3D(noise, vec3(r.mul(62.0), k, 0.8), 0).z;
    const dustClump = texture3D(noise, vec3(at.mul(14.0), k.add(0.35)), 0).x;
    const iceSparkle = texture3D(noise, vec3(at.mul(68.0), k.add(0.72)), 0).z;
    const grain = g1.mul(0.34).add(g2.mul(0.34)).add(g3.mul(0.20)).add(dustClump.mul(0.12));
    const cRing = mix(float(0.20), float(1.0), smoothstep(inner + 0.14, inner + 0.38, r));
    const aRing = mix(float(1.0), float(0.68), smoothstep(inner + (outer - inner) * 0.62, outer - 0.12, r));
    const gap1 = smoothstep(0.012, 0.048, r.sub(inner + (outer - inner) * 0.58).abs());
    const gap2 = smoothstep(0.006, 0.020, r.sub(inner + (outer - inner) * 0.83).abs());
    const pos = vec3(at.x, 0, at.y.negate());
    const along = dot(pos, starLocal), miss = length(pos.sub(starLocal.mul(along)));
    const shade = float(1).sub(smoothstep(1.015, 0.985, miss).mul(smoothstep(0.02, -0.02, along)));
    const viewW = normalize(cameraPosition.sub(positionWorld));
    const backlit = dot(viewW, star).negate().clamp(0, 1).pow(3.2);
    const ndvRing = viewW.dot(normalWorld).abs();
    const optDepth = float(1).div(max(float(0.34), ndvRing)).clamp(1.0, 1.95);
    const ringAlong = dot(pos, starLocal);
    const ringFront = mix(float(2.6), float(-2.6), engulf);
    const ringDist = ringAlong.sub(ringFront);
    const ringLine = ringDist.div(0.18).mul(ringDist.div(0.18)).negate().exp().mul(smoothstep(0.02, 0.18, engulf));
    const ringBurn = vec3(2.4, 1.35, 0.55).mul(ringLine).mul(g3.mul(0.7).add(0.55)).mul(0.65);
    const ringLeft = float(1).sub(smoothstep(-0.08, 0.36, ringDist).mul(smoothstep(0.02, 0.18, engulf)));
    const ringColBase = mix(mix(vec3(0.32, 0.27, 0.23), vec3(0.76, 0.67, 0.56), grain), vec3(0.88, 0.84, 0.78), iceSparkle.pow(3.5).mul(0.45));
    const scatterLit = ringColBase.mul(shade.mul(float(0.68).add(backlit.mul(0.85))).add(0.015)).add(ringBurn);
    ringMat.colorNode = scatterLit;
    ringMat.opacityNode = smoothstep(inner, inner + 0.05, r).mul(smoothstep(outer, outer - 0.16, r))
      .mul(cRing).mul(aRing).mul(smoothstep(0.16, 0.62, grain).mul(0.78).add(0.22))
      .mul(gap1.mul(0.94).add(0.06)).mul(gap2.mul(0.78).add(0.22))
      .mul(ringLeft.add(ringLine.mul(0.55)).clamp(0, 1)).mul(0.48).mul(optDepth).clamp(0, 0.78).mul(seen);
    g.add(ball);
    if (!p.ring) return g;
    const ring = new THREE.Mesh(new THREE.RingGeometry(p.radius * 1.24, p.radius * 2.50, 256, 1), ringMat);
    ring.quaternion.copy(tilt).multiply(q.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)));
    ring.renderOrder = 2;
    g.add(ring);
    return g;
  }

  /** One broken moon, shared by all of them and turned differently each time: a ball with a corner split off along flat faults. */
  private moonShape() {
    if (this.moonGeo) return this.moonGeo;
    const geo = new THREE.IcosahedronGeometry(1, 72), a = geo.getAttribute('position'), shape = shapeOf(1), cut = shapeOf(4), n = new THREE.Vector3();
    const faults = Array.from({ length: 9 }, (_, i) => ({ n: BITE.clone().add(v.set(Math.sin(i * 2.4), Math.cos(i * 3.7), Math.sin(i * 5.1 + 1)).multiplyScalar(0.16 + 0.05 * i)).normalize(), at: 0.74 + 0.018 * i }));
    for (let i = 0; i < a.count; i++) {
      n.fromBufferAttribute(a, i).normalize();
      let r = 0.985 + (shape(n) - 0.8) * 0.03;
      for (const f of faults) { const k = n.dot(f.n); if (k > 0.2) r = Math.min(r, (f.at + (cut(v.copy(n).applyAxisAngle(f.n, 2.1)) - 0.8) * 0.09) / k); }
      a.setXYZ(i, n.x * r, n.y * r, n.z * r);
    }
    geo.computeVertexNormals();
    return (this.moonGeo = geo);
  }

  private makeMoon(p: Planet): THREE.Group {
    const g = new THREE.Group(), geo = this.moonShape(), scorch = uniform(0), engulf = uniform(0);
    g.userData.sun = new THREE.Vector3(); g.userData.star = new THREE.Vector3(); g.userData.scorch = scorch; g.userData.engulf = engulf;
    const mat = new THREE.MeshBasicNodeMaterial(), n = positionGeometry, { noise, facets } = this.gas;
    const turn = new THREE.Quaternion().setFromAxisAngle(v.set(0.3, 1, 0.1).normalize(), -0.7 + (p.seed % 11) * 0.2), un = turn.clone().invert();
    const sun = g.userData.sun as THREE.Vector3, star = g.userData.star as THREE.Vector3;
    const turned = uniform(new THREE.Vector3()).onRenderUpdate(() => v3.copy(sun).applyQuaternion(un).clone() as never);
    const starLocal = uniform(new THREE.Vector3()).onRenderUpdate(() => v3.copy(star).applyQuaternion(un).clone() as never);
    const big = texture3D(noise, n.mul(0.55).add(0.2), 0), mid = texture3D(noise, n.mul(2.8), 0), small = texture3D(noise, n.mul(9.5), 0);
    const fac = texture3D(facets, n.mul(3.4).add(0.13), 0), micro = texture3D(facets, n.mul(12.0).add(0.47), 0);
    const warp = big.xyz.sub(0.5).mul(0.26).add(mid.xyz.sub(0.5).mul(0.08));
    const macroFac = texture3D(facets, n.mul(0.95).add(warp).add(0.17), 0);
    const subFac = texture3D(facets, n.mul(2.1).add(warp.mul(0.5)).add(0.41), 0);
    const relief = normalize(normalGeometry.add(fac.xyz.sub(0.5).mul(0.48)).add(micro.xyz.sub(0.5).mul(0.22)));
    const day = smoothstep(-0.03, 0.58, dot(relief, turned));
    const craterRim = smoothstep(0.18, 0.02, fac.w).mul(0.32);
    const rockCol = mix(vec3(0.14, 0.14, 0.15), vec3(0.48, 0.46, 0.43), big.x.mul(0.5).add(mid.w.mul(0.35)).add(small.x.mul(0.25))).mul(smoothstep(0.08, 0.52, mid.w).mul(0.45).add(0.65)).add(craterRim.mul(0.14));
    const interior = smoothstep(0.92, 0.72, length(n));
    const fissure = smoothstep(0.07, 0.0, fac.w).add(small.z.pow(7.5).mul(0.65)).clamp(0, 1);
    const innerMagma = vec3(2.4, 0.62, 0.14).mul(interior).mul(fissure.mul(1.6).add(0.14)).mul(0.65);

    // ---- Clean Astronomically Sharp Moon Incineration Wave (Zero Cartoon Vertex Bulge!) ----
    const starCos = dot(normalize(n), starLocal);
    const frontCos = mix(float(1.14), float(-1.20), engulf);
    const waveWobble = big.x.sub(0.5).mul(0.14).add(mid.y.sub(0.5).mul(0.06));
    const dist = starCos.add(waveWobble).sub(frontCos);
    const shockLip = dist.div(0.062).mul(dist.div(0.062)).negate().exp().mul(smoothstep(0.01, 0.14, engulf));
    const swept = smoothstep(-0.04, 0.11, dist).mul(smoothstep(0.01, 0.12, engulf));
    const afterglow = dist.max(0).mul(-2.8).exp();

    // Behind the racing shock-ring: scorched obsidian basalt laced with crisp fine-scale magma fractures!
    const lavaVeins = smoothstep(0.11, 0.0, macroFac.w).add(smoothstep(0.06, 0.0, subFac.w).mul(0.5)).clamp(0, 1);
    const magmaCrust = mix(vec3(0.028, 0.020, 0.019), mix(vec3(2.3, 0.42, 0.06), vec3(4.2, 2.9, 1.5), afterglow.mul(0.6).add(lavaVeins.mul(0.35)).clamp(0, 1)), lavaVeins.mul(0.9).add(afterglow.mul(0.38)).clamp(0, 1));
    const shockFire = vec3(4.8, 3.4, 1.9).mul(shockLip).mul(mid.z.mul(0.45).add(0.75));
    const faceStar = smoothstep(0.02, 0.88, starCos);
    const precursor = vec3(2.1, 0.9, 0.3).mul(faceStar.pow(2.0)).mul(smoothstep(0.14, 0.95, scorch)).mul(0.4);
    const rim = mix(vec3(0.48, 0.52, 0.58), vec3(3.1, 2.0, 1.05), smoothstep(0.15, 0.85, scorch)).mul(limb(3.3)).mul(day.add(faceStar.mul(scorch)).clamp(0, 1.4)).mul(0.38);
    const untouched = rockCol.mul(day.mul(0.58)).add(rockCol.mul(vec3(0.008, 0.010, 0.014))).add(innerMagma);
    const seen = float(1).sub(perObject('hidden'));
    mat.colorNode = mix(untouched, magmaCrust, swept.mul(0.92)).add(precursor).add(shockFire).add(rim);
    mat.transparent = false; mat.opacityNode = seen;
    const ball = new THREE.Mesh(geo, mat);
    ball.userData = { solid: true, hidden: 0 };
    ball.scale.setScalar(p.radius);
    ball.quaternion.copy(turn);
    g.add(ball); g.userData.ball = ball;
    const umbra = this.makeUmbra(p, scorch, engulf);
    g.add(umbra); g.userData.umbra = umbra;
    const count = 900, chip = this.chip.clone(), bits = new THREE.InstancedMesh(chip, this.batches[0][0].mesh.material, count), sizes = new Float32Array(count), seeds = new Float32Array(count).map(() => Math.random()), spins = new Float32Array(count * 4);
    v3.copy(BITE).applyQuaternion(ball.quaternion);
    for (let i = 0; i < count; i++) {
      const t = Math.random() ** 1.5, s = 0.0016 + 0.05 * Math.random() ** 5 * (1 - t * 0.7);
      v.copy(v3).multiplyScalar(0.75 + t * 4.6).add(v2.set(0.35, 0.42, -1).multiplyScalar(t * t * 3.4)).addScaledVector(v2.randomDirection(), 0.05 + t * 0.4);
      bits.setMatrixAt(i, m4.compose(v.multiplyScalar(p.radius), q.random(), v2.setScalar(s * p.radius)));
      sizes[i] = s * p.radius * 0.6; q.toArray(spins, i * 4);
    }
    chip.setAttribute('size', new THREE.InstancedBufferAttribute(sizes, 1)); chip.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 1)); chip.setAttribute('spin', new THREE.InstancedBufferAttribute(spins, 4));
    bits.frustumCulled = false;
    g.add(bits);
    g.userData.bits = bits;
    return g;
  }

  private readonly lensFar = uniformArray([1e9, 1e9, 1e9, 1e9], 'float');
  private readonly lensNear = uniform(0);

  protected override syncLenses(w: World) {
    const arr = this.lens.array as THREE.Vector4[], far = this.lensFar.array as number[], cam = this.camera;
    arr.forEach((l, i) => { l.set(0, 0, 0, 0); far[i] = 1e9; });
    this.lensNear.value = 0;
    let i = 0;
    for (const m of w.mines) {
      if (i >= arr.length || m.arm > 0) continue;
      v.copy(m.pos).applyMatrix4(cam.matrixWorldInverse);
      if (v.z > -4) continue;
      const deep = -v.z;
      v.applyMatrix4(cam.projectionMatrix);
      far[i] = deep - 3;
      this.lensNear.value = this.lensNear.value ? Math.min(this.lensNear.value, deep - 3) : deep - 3;
      arr[i++].set(v.x * 0.5 + 0.5, 0.5 - v.y * 0.5, 15 / (2 * deep * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))), -0.5);
    }
  }

  // ---- The front, light and weather ----

  protected override syncChase(world: World, dt: number) {
    const w = world as OpenWorld, h = w.player.dead ? 0 : w.heat;
    this.heat.value = damp(this.heat.value, h, 3, dt);
    if (this.softFlashes) this.flash.value = Math.min(this.flash.value, 0.06);
    this.flash.value = damp(this.flash.value, 0, 7.5, dt);
    this.wave = damp(this.wave, 0, 1.1, dt);
    this.burn = damp(this.burn, w.travel === 'on' ? Math.min(1, w.player.vel.length() / 900) : 0, 2.2, dt);
    const away = w.away(w.player.pos, v3), k = this.heat.value;
    this.sunDir.value.copy(away).negate();
    // The light itself trembles as the front gets close, and jumps when a wave goes by.
    const t = this.time, tremble = 1 + k * k * 0.16 * (Math.sin(t * 7.3) * 0.5 + Math.sin(t * 17.9) * 0.3 + Math.sin(t * 2.1) * 0.6) + this.wave * 0.9 + this.gas.fury.light * (0.55 + k);
    this.sun.position.copy(w.player.pos).addScaledVector(away, -400);
    this.sun.target.position.copy(w.player.pos);
    this.sun.target.updateMatrixWorld();
    this.sun.intensity = (7.2 + k * k * 7.5) * tremble;
    this.sun.color.setRGB(1, lerp(0.91, 0.66, k * k), lerp(0.82, 0.42, k * k), THREE.LinearSRGBColorSpace);
    this.fill.position.copy(away).negate();
    this.fill.color.setRGB(lerp(0.65, 1.75, k), lerp(0.54, 0.72, k), lerp(0.45, 0.34, k), THREE.LinearSRGBColorSpace);
    this.fill.groundColor.setRGB(0.24, 0.28, 0.34, THREE.LinearSRGBColorSpace);
    this.fill.intensity = (0.42 + k * 0.95) * tremble;
    // Among rocks, light comes back off every wall.
    this.fill.intensity *= 1 + (this.closed = damp(this.closed, w.place ? CLOSED[w.place.kind] : 0, 0.8, dt)) * 1.1;
    this.scene.environmentIntensity = (0.62 + k * 0.6) * tremble;
    this.syncWorlds(w);

    if (k > 0.35 && w.travel !== 'on') for (let i = 0, n = Math.random() + (k - 0.35) * 320 * dt; i < Math.floor(n); i++) {
      v.randomDirection().multiplyScalar(20 + Math.random() * 95).add(this.camera.position).addScaledVector(away, -55);
      const s = 70 + Math.random() * 190;
      this.particles.spawn(v.x, v.y, v.z, away.x * s + w.player.vel.x, away.y * s + w.player.vel.y, away.z * s + w.player.vel.z, 0.8 + Math.random() * 0.9, [2.4, 1.15, 0.38], 0.45 + k, 0.05 + Math.random() * 0.08, 0.02, 0.16);
    }
  }

  /** Exhaust standing in the nozzles. Nothing in a vacuum leaves a line across the sky. */
  protected override engines(world: World, dt: number) {
    const w = world as OpenWorld, p = w.player, h = w.helm, working = Math.max(0, Math.min(1, -w.felt.z / 48)), out = v2.set(0, 0, 1).applyQuaternion(this.shipQuat);
    const power = (p.drifting ? 0.12 + working : 0.2 + Math.max(0, h.throttle) * 0.5 + working * 0.6) + this.surge * 0.9 + this.burn * 0.8;
    this.surge = damp(this.surge, 0, 3.4, dt);
    for (const t of this.trails) this.plumes.add(v.copy(t.local).applyQuaternion(this.shipQuat).add(p.pos), out, (1.6 + power * 3.6) * (0.94 + 0.06 * Math.sin(this.time * 83 + t.local.x)), t.width, 0.35 + power * 0.75);
    // Side thrusters do the shoving in a dash.
    if (p.dashTime > 0) for (const z of [-1.9, 1.3]) this.plumes.add(v.set(0, 0, z).applyQuaternion(this.shipQuat).add(p.pos).addScaledVector(p.dashDir, -1.5), v3.copy(p.dashDir).negate(), 6.5, 0.4, 1.5);
    // Every turn and every shove is made by small jets, each firing only when it would help.
    PORTS.forEach((port, i) => {
      // From the seat, a jet on the nose is a flash in your face.
      if (this.inside && port.at.z < 0) return;
      const on = Math.max(0, port.turn.dot(h.twist) * 1.1 - port.out.dot(h.shove) * 0.9 - 0.06), k = (this.jets[i] = damp(this.jets[i] ?? 0, Math.min(1, on), 24, dt));
      if (k > 0.05) this.plumes.add(v.copy(port.at).applyQuaternion(this.shipQuat).add(p.pos), v3.copy(port.out).applyQuaternion(this.shipQuat), (0.7 + 2.3 * k) * (0.88 + 0.12 * Math.sin(this.time * 97 + i * 2)), 0.13, 0.25 + 0.75 * k);
    });
  }
  private readonly jets: number[] = [];
  /** The jets above already show what a slide costs. */
  protected override sliding() {}

  protected override shipEngines(e: Enemy, s: ShipView) {
    // Great ships arrive on a burn you can see from the far side of the sky.
    const out = v2.set(0, 0, 1).applyQuaternion(e.quat), push = e.capital ? (e.age < ARRIVE.time ? 1.2 + 5 * (1 - e.age / ARRIVE.time) : 0.5) : Math.min(1.4, 0.35 + e.vel.length() / 70);
    for (const t of s.trails) this.plumes.add(v.copy(t.local).applyQuaternion(e.quat).add(e.pos), out, t.width * (e.capital ? 1.5 + push * 5 : 4 + push * 7), t.width, Math.min(1.6, 0.3 + push * 0.7));
  }

  protected override smoulder(e: Enemy, hurt: number, dt: number) {
    const s = this.ships.get(e.id);
    if (s) s.hull.userData.hurt = hurt;
    if (Math.random() > dt * 9 * hurt) return;
    const at = v.randomDirection().multiplyScalar(e.radius * (e.hull ? 0.9 : 0.45)).add(e.hull ? e.hull[Math.floor(Math.random() * e.hull.length)].world : e.pos), big = e.hull ? 7 : e.type === 'hulk' ? 2.4 : 1;
    this.blasts.add(at, { kind: 'puff', radius: (1.8 + Math.random() * 1.6) * big, dur: 0.8, after: 1.8, vel: v2.copy(e.vel).multiplyScalar(0.55), drag: 0.8, hot: hurt * 0.8, soot: 0.85, skip: 0.08 });
    this.embers.burst(at, 3, 12, 1, HOT, { vel: e.vel });
  }

  protected override looseFx(b: Body, dt: number) {
    if (b.bomb && Math.random() < dt * 40) this.blasts.add(b.pos, { kind: 'puff', radius: 1.6, dur: 0.5, after: 1, vel: v.copy(b.vel).multiplyScalar(0.3), hot: 0.95, soot: 0.7, skip: 0.05 });
    if ((b.bomb || b.weapon) && Math.random() < dt * (b.bomb ? 60 : 12)) this.embers.burst(b.pos, 1, 7, 0.9, HOT, { from: 1, vel: b.vel });
  }

  /** Shells are small and very fast: what you see is a burning base and the line it draws. */
  protected override syncShots(w: World) {
    const T_ = this.tracers;
    this.shots.count = 0;
    T_.begin();
    for (const s of w.shots) {
      const mine = s.owner === 0, pulse = s.kind === 'pulse', speed = s.vel.length(), dir = v2.copy(s.vel).divideScalar(Math.max(1, speed));
      const born = this.born.get(s) ?? (this.born.set(s, s.life + this.step), s.life + this.step);
      const col: RGB = !mine ? SHOT.foe
        : s.kind === 'mortar' ? [7.5, 2.3, 0.65]
        : s.kind === 'missile' ? [6.2, 3.0, 1.2]
        : s.kind === 'repeater' ? [2.2, 5.4, 6.2]
        : s.kind === 'harpoon' ? [6.4, 5.2, 3.6]
        : s.kind === 'rotary' ? [6.0, 4.4, 1.6]
        : pulse ? SHOT.pulse : SHOT.flak;
      const width = s.kind === 'mortar' ? 0.55 : s.kind === 'harpoon' ? 0.16 : s.kind === 'missile' ? 0.13 : pulse ? 0.062 : mine ? 0.06 : 0.19;
      const tail = s.kind === 'mortar' ? 0.03 : s.kind === 'harpoon' ? 0.036 : s.kind === 'missile' ? 0.045 : pulse ? 0.021 : mine ? 0.013 : 0.03;
      T_.add(s.pos, dir, speed * Math.min(born - s.life, tail), width, col);
      // Homing micro-missiles leave crisp vacuum ion exhaust sparks (zero cotton-ball smoke!).
      if (s.kind === 'missile' && Math.random() < this.step * 28) {
        this.embers.burst(s.pos, 1, 9, 0.24, HOT, { vel: v.copy(s.vel).multiplyScalar(0.25), size: 0.05 });
      }
      // Flak airbursts flash as sharp metallic shrapnel glints without blocking space with grey fog.
      if (s.kind === 'pellet' && s.life <= this.step * 1.5 && !this.spent.has(s)) {
        this.spent.add(s);
        this.puffs.add(s.pos, { to: mine ? 0.85 : 0.7, from: 0.15, life: 0.42, vel: v.copy(s.vel).multiplyScalar(0.14), drag: 2.8, pale: 0.12, thick: 0.18, hot: 0.65 });
        this.embers.glow(s.pos, 0.85, 0.045, [3, 1.9, 0.9]);
        this.embers.burst(s.pos, 5, 46, 0.32, HOT, { vel: v.copy(s.vel).multiplyScalar(0.3) });
      }
    }
    T_.end();
  }

  protected override syncMines(w: World) {
    const seen = new Set<number>();
    for (const m of w.mines) {
      seen.add(m.id);
      let g = this.mines.get(m.id);
      if (!g) {
        const case_ = new THREE.Mesh(this.assets.parts.mineShell, this.hardware), { hole, disc } = this.mineLook, d = disc.clone();
        case_.scale.setScalar(0.95); case_.userData = { heat: 0, flash: 0 }; case_.castShadow = true;
        d.layers.set(FX);
        g = new THREE.Group().add(case_, hole.clone(), d);
        g.quaternion.random();
        this.scene.add(g);
        this.mines.set(m.id, g);
      }
      const armed = m.arm <= 0, [box, hole, disc] = g.children, k = armed ? Math.min(1, (T.mine.life - m.life) * 1.6) : 0;
      g.position.copy(m.pos);
      box.visible = !armed; hole.visible = disc.visible = armed;
      if (!armed) box.rotation.set(this.time * 5, this.time * 3, 0);
      hole.scale.setScalar(Math.max(0.05, k)); disc.scale.setScalar(Math.max(0.05, k * (1 - Math.max(0, 0.35 - m.life) * 2)));
      if (armed) this.infall(m);
    }
    for (const [id, g] of this.mines) if (!seen.has(id)) { retire(g); this.mines.delete(id); }
  }

  /** Dust wound in on a spiral, heating as it goes. */
  protected override infall(m: Mine) {
    const g = this.mines.get(m.id)!;
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * 6.28, r = 12 + Math.random() * 30;
      v.set(Math.cos(a) * r, Math.sin(a) * r, (Math.random() - 0.5) * r * 0.5).applyQuaternion(g.quaternion);
      v2.set(-Math.sin(a), Math.cos(a), 0).applyQuaternion(g.quaternion).multiplyScalar(r * 0.9).addScaledVector(v, -1.9);
      this.embers.spawn(m.pos.x + v.x, m.pos.y + v.y, m.pos.z + v.z, v2.x, v2.y, v2.z, 0.5, HOT, 0.35, 0.05, 0.02, 0.1);
    }
  }

  /** A steel cable: slack in flight, dead straight under load, and only hot where the strain is. */
  protected override syncTether(w: World, dt: number) {
    const t = w.tether;
    this.tetherSnap = damp(this.tetherSnap, 0, 9, dt);
    if (t.mode === 'idle') return;
    const from = v3.set(0, -0.9, -1.6).applyQuaternion(this.shipQuat).add(w.player.pos), line = v2.subVectors(t.tip, from), long = line.length(), n = this.tetherPts.length;
    const pull = t.mode === 'rip' ? t.strain : t.mode === 'swing' ? 0.8 : 0, slack = t.mode === 'fly' ? 0.05 : t.mode === 'hold' ? 0.035 : 0.004;
    const buzz = t.mode === 'rip' ? 0.05 * t.strain : 0;
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1), sag = Math.sin(f * Math.PI);
      this.tetherPts[i].copy(from).addScaledVector(line, f).addScaledVector(w.up, -sag * long * slack + sag * buzz * Math.sin(this.time * 160 + i)).addScaledVector(w.right, sag * long * slack * 0.5 * Math.sin(f * 5 + this.time * 3));
    }
    const hot = pull * pull, c: RGB = [0.42 + 2 * hot, 0.4 + 0.75 * hot, 0.38 + 0.1 * hot];
    this.ribbons.add(this.tetherPts, n, this.camera.position, c, () => [0.075 + pull * 0.03, 0.8 + this.tetherSnap]);
    this.particles.glow(t.tip, 0.5 + pull, 0.04, [1.6, 0.9, 0.45], 0.25 + pull * 0.6);
    if (t.mode === 'rip' && Math.random() < 0.7) this.particles.burst(t.tip, 2, 30 * t.strain + 8, 0.4, [2.1, 1, 0.4], { gain: 1.2, size: 0.09 });
  }

  private visRoll = 0;
  private visPitch = 0;
  private visYaw = 0;

  /**
   * The ship's attitude: in cockpit view, true physics quaternion; in 3rd-person view, adds realistic
   * visual starfighter banking, pitch-lean, and yaw-lead into turns & strafes while keeping the horizon level!
   */
  protected override attitude(w: World) {
    this.aimQuat(w, this.shipQuat);
    if (this.inside || this.showcase) return;
    const ow = w as OpenWorld, h = ow.helm, dt = Math.max(0.001, this.step);
    // Bank cleanly into yaw turns (rate.y) AND lateral strafe (shove.x), lean nose into pitch/yaw input!
    const targetRoll = THREE.MathUtils.clamp(h.rate.y * 0.44 - h.shove.x * 0.34 - h.stick.x * 0.24, -0.56, 0.56);
    const targetPitch = THREE.MathUtils.clamp(h.rate.x * 0.14 + h.stick.y * 0.12 - h.shove.y * 0.10, -0.22, 0.22);
    const targetYaw = THREE.MathUtils.clamp(h.rate.y * 0.15 - h.stick.x * 0.16, -0.26, 0.26);
    this.visRoll = damp(this.visRoll, targetRoll, 7.5, dt);
    this.visPitch = damp(this.visPitch, targetPitch, 9.0, dt);
    this.visYaw = damp(this.visYaw, targetYaw, 9.0, dt);
    this.shipQuat.multiply(q.setFromEuler(new THREE.Euler(this.visPitch, this.visYaw, this.visRoll, 'YXZ')));
  }

  /**
   * Where you watch from. The camera hangs behind the ship on springs: it turns late, so you see the hull roll, bank,
   * and slide laterally across the viewport before the camera catches up. A cockpit camera stays tight & steady.
   */
  protected override syncCamera(world: World, dt: number) {
    const w = world as OpenWorld, was = this.inside;
    // Looking back is done from outside: there's a ship in the way.
    this.inside = this.cockpit && !this.lookBack && !w.player.dead && !this.showcase;
    if (was !== this.inside) { this.fresh = true; this.back = this.lookBack ? 1 : 0; this.boom = 13.2; }
    const p = w.player, speed = p.vel.length(), cam = this.camera, fwd = v2, up = v3, s0 = w.helm.stick, h0 = w.helm;
    this.aimQuat(w, q);
    if (this.fresh) { this.eyes.copy(q); this.fresh = false; }
    // Looser 3rd-person chase-cam spring (7.8 vs 14) so turning & banking visibly swing the fighter across the frame!
    this.eyes.slerp(q, 1 - Math.exp(-(this.inside ? 28 : 7.8) * dt));
    this.boom = damp(this.boom, 14.0 + Math.min(2.6, speed * 0.018) + this.burn * 5.2 + (p.dead ? 18 : 0), 3.2, dt);
    // Lateral & vertical camera spring lag from G-forces + turn rate so the ship visibly shifts sideways when carving turns!
    if (dt > 0) {
      v.copy(w.felt).multiplyScalar(this.inside ? -0.022 : -0.042);
      if (!this.inside) {
        v.x += h0.rate.y * 1.85 - h0.shove.x * 1.1;
        v.y += -h0.rate.x * 1.15 - h0.shove.y * 0.7;
      }
      v.x = THREE.MathUtils.clamp(v.x, -2.8, 2.8); v.y = THREE.MathUtils.clamp(v.y, -1.6, 1.6); v.z = THREE.MathUtils.clamp(v.z, -2.4, 3.6);
      const h = Math.min(dt, 0.033);
      this.sway.addScaledVector(v.sub(this.offset), 62 * h).multiplyScalar(Math.exp(-10.5 * h));
      this.offset.addScaledVector(this.sway, h);
    }
    // Subtle look-ahead into turns without detaching the horizon from your aim.
    this.leadYaw = damp(this.leadYaw, -s0.x * 0.05, 8, dt); this.leadPitch = damp(this.leadPitch, s0.y * 0.04, 8, dt);
    cam.quaternion.copy(this.eyes).multiply(q.setFromEuler(new THREE.Euler(this.leadPitch, this.leadYaw, 0, 'YXZ')));
    fwd.set(0, 0, -1).applyQuaternion(this.eyes); up.set(0, 1, 0).applyQuaternion(this.eyes);
    cam.position.copy(this.offset).applyQuaternion(this.eyes).add(p.pos).addScaledVector(up, 4.55).addScaledVector(fwd, -this.boom);
    for (const a of w.asteroids) {
      v.subVectors(cam.position, a.pos);
      const min = a.radius * 1.06 + 1.5;
      if (v.lengthSq() < min * min && a.radius < 60) cam.position.copy(a.pos).addScaledVector(v.normalize(), min);
    }
    if (this.inside) {
      // Strapped in: your head gives a few centimetres where the outside view swings by metres, and turns a little late.
      this.head.copy(this.offset).multiplyScalar(0.022);
      cam.position.copy(EYE).addScaledVector(this.head, 1 / 3).applyQuaternion(w.helm.quat).add(p.pos);
    }
    this.back = damp(this.back, this.lookBack && !p.dead ? 1 : 0, 9, dt);
    if (this.back > 0.002) {
      // Swing round the ship on an arc, so you keep hold of which way you're flying.
      q.setFromAxisAngle(up, this.back * (Math.PI - 0.32));
      cam.quaternion.premultiply(q);
      cam.position.sub(p.pos).applyQuaternion(q).multiplyScalar(1 - this.back * 0.22).addScaledVector(up, -this.back * 3.4).add(p.pos);
    }
    if (this.showcase) {
      const g = this.showcase, t = (this.showTime += dt), slow = this.calm ? 0 : 1, d = w.away(p.pos, v).negate(), side = new THREE.Vector3().crossVectors(d, w.up).normalize(), over = new THREE.Vector3().crossVectors(side, d);
      const yaw = -g.x + slow * Math.sin(t * 0.045) * 0.05, pitch = -g.y + slow * Math.sin(t * 0.031 + 1) * 0.025;
      fwd.copy(d).multiplyScalar(Math.cos(yaw)).addScaledVector(side, Math.sin(yaw)).normalize().multiplyScalar(Math.cos(pitch)).addScaledVector(over, Math.sin(pitch)).normalize();
      cam.position.copy(p.pos).addScaledVector(fwd, -g.far).addScaledVector(side, -g.side + slow * Math.sin(t * 0.06) * 0.7).addScaledVector(over, -g.low + slow * Math.sin(t * 0.05 + 2) * 0.35);
      cam.up.copy(over); cam.lookAt(v.copy(cam.position).add(fwd)); cam.up.set(0, 1, 0);
      this.offset.set(0, 0, 0); this.shake = 0; this.fresh = true;
    }
    this.shake = damp(this.shake, 0, 4, dt);
    const s = this.shake ** 2 + (this.heat.value ** 6 * 0.16 + this.wave * 0.1 + this.burn * 0.03) * this.look.shake, t = this.time;
    const n = (k: number) => Math.sin(t * 61 + k * 5.1) * 0.6 + Math.sin(t * 97 + k * 9.7) * 0.4;
    if (this.inside) { this.head.x += n(1) * s * 0.012; this.head.y += n(2) * s * 0.012; } else cam.position.addScaledVector(w.right, n(1) * s * 0.6).addScaledVector(up, n(2) * s * 0.6);
    if (dt > 0) {
      const j = this.jolt, h = Math.min(dt, 0.033);
      j.z -= (j.x * 260 + j.z * 21) * h; j.w -= (j.y * 260 + j.w * 21) * h; j.x += j.z * h; j.y += j.w * h;
      cam.quaternion.multiply(q.setFromEuler(new THREE.Euler(j.x * this.look.shake * 0.55, j.y * this.look.shake * 0.55, 0)));
    }
    cam.quaternion.multiply(q.setFromEuler(new THREE.Euler(n(3) * s * 0.014, n(4) * s * 0.014, n(5) * s * 0.02)));
    cam.fov = this.showcase ? 46 : damp(cam.fov, this.look.fov - (this.inside ? 3 : 8) + Math.min(4, Math.max(0, speed - 60) * 0.04) + this.burn * 14, 4, dt);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.stars.mesh.position.copy(cam.position);
    this.stars.pixel.value = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) / this.target.height;
    // Delicate sunlit micrometeorite glints rather than heavy white rain streaks.
    this.dust.vel.value.copy(p.vel).addScaledVector(this.sunDir.value, 22 + 210 * this.heat.value ** 2).clampLength(0, 520);
    this.dust.gain.value = this.showcase ? 0.08 : 0.13 + 0.34 * this.heat.value;
    // Zero idle chromatic aberration so calm flight & dogfights stay fringe-free and razor sharp.
    this.warp.value = s * 0.006 + this.burn * 0.012;

    // Look into the blast and the eye stops down cleanly so filaments stay readable instead of white-out.
    const face = v.set(0, 0, -1).applyQuaternion(cam.quaternion).dot(this.sunDir.value), bright = smooth(-0.1, 0.72, face);
    this.exposure.value = damp(this.exposure.value, lerp(1.16, lerp(0.58, 0.42, this.heat.value), bright), 2.2, dt);
    v.copy(this.sunDir.value).multiplyScalar(1000).add(cam.position).applyMatrix4(cam.matrixWorldInverse);
    if (v.z < -1) { v.applyMatrix4(cam.projectionMatrix); this.starAt.value.set(v.x * 0.5 + 0.5, 0.5 - v.y * 0.5, smooth(0.1, 0.7, face) * (0.7 + this.wave), 0); } else this.starAt.value.z = 0;
  }

  private readonly warm = new THREE.Vector4(0.5, 0.2, 0.08, 0);
  private syncSkin(w: World, dt: number) {
    const s = this.skin, k = this.heat.value;
    s.age.value += dt;
    s.sheath.value = smooth(0.72, 1, k) * 0.32;
    s.wind.value.copy(this.sunDir.value).applyQuaternion(q.copy(this.shipQuat).invert());
    this.shield.visible = !w.player.dead && (s.age.value < 1.2 || s.sheath.value > 0.01);
  }

  /** Draw one of everything behind the title, so the first explosion of a run doesn't stop to build its shaders. */
  private warmUp() {
    if (this.warm2 > 2) return;
    this.warm2++;
    const at = this.warmed;
    if (this.warm2 === 1) {
      const p = v.set(0, 0, -160).applyQuaternion(this.camera.quaternion).add(this.camera.position).clone(), quat = new THREE.Quaternion();
      this.blasts.add(p, { radius: 5, dur: 1 });
      for (const k of ['player', 'light', 'great'] as const) this.wreckage.add(this.assets.playerPieces.slice(0, 1), this.broken[k], p, quat, ZERO, 0);
      for (let i = 0; i < 5; i++) this.shards.throw(i, p, ZERO, 0.1, 0.02, 0, 1);
      for (const k of ['light', 'great'] as const) at.add(new THREE.Mesh(this.assets.player, this.skins[k]));
      const { hole, disc } = this.mineLook, d = disc.clone();
      d.layers.set(FX);
      at.add(hole.clone(), d, new THREE.Mesh(this.assets.parts.flak, this.hardware), new THREE.Mesh(this.assets.player, this.wreckMat));
      at.children.forEach((o) => { o.castShadow = o.receiveShadow = true; o.userData = { heat: 0, flash: 0 }; });
      at.position.copy(p);
      this.scene.add(at);
      this.shield.visible = true;
      this.flashes.add(p, v3.set(1, 0, 0), 1, 0.4, 0.01, ZERO); this.puffs.add(p, { to: 0.5, life: 0.4, thick: 0.05 }); this.wakes.add([p, p.clone().addScaledVector(v3, 2)], 0.1, 0.01, false, 0.4); this.scars.add(p, v3, 1, 1, 0, 1, null); this.shards.throw(5, p, ZERO, 0.02, 0.1, 0, 1);
    } else if (this.warm2 === 3) { retire(at); this.blasts.clear(); this.wreckage.clear(); this.scars.clear(); }
  }
  private warm2 = 0;
  private readonly warmed = new THREE.Group();

  override render(w: World, dt: number) {
    const { renderer: r, camera: cam } = this;
    this.resizeTargets();
    this.time += dt; this.step = dt;
    this.syncCamera(w, dt);
    this.ribbons.begin();
    this.plumes.begin();
    this.syncRocks(w);
    this.syncChase(w, dt);
    this.syncDying(dt);
    this.wreckage.update(dt, cam.position);
    this.syncShips(w, dt);
    this.syncBodies(w, dt);
    this.syncMines(w);
    this.syncShots(w);
    this.syncPlayer(w, dt);
    if (!w.player.dead) this.ship.visible = !this.inside;
    this.syncTether(w, dt);
    this.workGuns(w, dt);
    this.ribbons.end();
    this.plumes.end();
    // Fire light: up at once, down as the fire cools, never steady.
    this.lights.forEach((l, i) => { l.t += dt; const k = l.t / l.life; l.light.intensity = k >= 1 ? 0 : l.power * Math.exp(-3.2 * k) * (1 - k) * (0.86 + 0.14 * Math.sin(this.time * 47 + i * 9) * Math.sin(this.time * 31)); });
    this.syncSkin(w, dt);
    this.warmUp();
    this.syncLenses(w);
    this.embers.eyeVel.value.copy(w.player.vel);
    this.embers.pixel.value = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) / this.target.height * 1.6;
    this.embers.update(this.time);
    this.shards.update(this.time);
    this.grit.update(cam.position, w.player.vel, (w as OpenWorld).travel === 'on' ? 0 : (w as OpenWorld).place ? 1 : 0.4);
    this.blasts.sun.value.set(this.sunDir.value.x, this.sunDir.value.y, this.sunDir.value.z, 0);
    this.blasts.sunCol.value.set(this.sun.color.r, this.sun.color.g, this.sun.color.b, 0).multiplyScalar(this.sun.intensity * 0.3);
    this.blasts.amb.value.set(0.11, 0.115, 0.13, 0).addScaledVector(this.warm, this.heat.value);
    this.blasts.update(dt, cam.position);
    this.wakes.pixel.value = this.tracers.pixel.value = this.embers.pixel.value;
    for (const x of [this.flashes, this.puffs, this.wakes]) x.update(this.time);
    this.scars.update(dt, w.enemies, cam.position);

    r.setRenderTarget(this.target);
    r.autoClear = true;
    cam.layers.set(0);
    r.render(this.scene, cam);
    this.gas.shadow = (this.csm as unknown as { lights: THREE.DirectionalLight[] } | null)?.lights.at(-1)?.shadow ?? null;
    this.gas.sunlight.set(this.sun.color.r, this.sun.color.g, this.sun.color.b).multiplyScalar(this.sun.intensity * 0.024);
    this.gas.render(w as OpenWorld, cam, dt, (0.36 - this.heat.value * 0.1) * (1 + this.wave * 0.8 + this.gas.fury.light * (this.softFlashes ? 0.12 : 0.5)));
    r.setRenderTarget(this.target);
    r.autoClear = false;
    this.blend.render(r);
    this.blasts.render(r, cam, this.target, this.scars);
    cam.layers.set(FX);
    r.render(this.scene, cam);
    this.inCabin.value = this.inside ? 1 : 0;
    if (this.inside) {
      const flash = this.lights.reduce((n, l) => n + l.light.intensity / (60 + l.light.position.distanceToSquared(cam.position)), 0) + this.flash.value * 6;
      this.cabin.calm = this.calm;
      this.cabin.update(w as OpenWorld, cam, this.shipQuat, this.head, this.sunDir.value, this.sun, this.fill, this.scene.environmentIntensity, Math.min(9, flash), dt);
      r.setRenderTarget(this.cabinTarget);
      r.setClearColor(0x000000, 0);
      r.autoClear = true;
      r.render(this.cabin.scene, this.cabin.camera);
      r.setClearColor(0x000000, 1);
    }
    cam.layers.enableAll();
    r.autoClear = true;
    r.setRenderTarget(null);
    this.final.render();
  }
}

/** Cassini/Hubble gas giant palettes: warm Saturnian amber-ochre, Jovian sienna-cream, cool Titan bronze, deep slate-gold. */
const WORLDS: [number, number, number][][] = [
  [[0.36, 0.24, 0.15], [0.74, 0.64, 0.50], [0.56, 0.42, 0.28]],
  [[0.26, 0.16, 0.12], [0.68, 0.56, 0.44], [0.52, 0.28, 0.18]],
  [[0.28, 0.23, 0.17], [0.70, 0.62, 0.48], [0.46, 0.38, 0.30]],
  [[0.18, 0.26, 0.34], [0.54, 0.64, 0.72], [0.34, 0.46, 0.54]],
  [[0.32, 0.20, 0.14], [0.64, 0.48, 0.36], [0.48, 0.36, 0.28]],
];
/** Manoeuvring jets: where each one is, which way it blows, and which way that turns the ship. */
const PORTS = ([
  [0.7, 0.55, -2.9, 0, 1, 0], [-0.7, 0.55, -2.9, 0, 1, 0], [0.7, -0.75, -2.9, 0, -1, 0], [-0.7, -0.75, -2.9, 0, -1, 0],
  [1.15, 0, -2.6, 1, 0, 0], [-1.15, 0, -2.6, -1, 0, 0], [2.5, 0.1, 2.1, 1, 0, 0], [-2.5, 0.1, 2.1, -1, 0, 0],
  [2.5, 0.6, 1.2, 0, 1, 0], [-2.5, 0.6, 1.2, 0, 1, 0], [2.5, -0.5, 1.2, 0, -1, 0], [-2.5, -0.5, 1.2, 0, -1, 0],
  [1.0, -0.2, -3.1, 0.25, 0, -1], [-1.0, -0.2, -3.1, -0.25, 0, -1],
] as const).map(([x, y, z, a, b, c]) => {
  const at = new THREE.Vector3(x, y, z), out = new THREE.Vector3(a, b, c).normalize(), turn = at.clone().cross(out).negate();
  return { at, out, turn: turn.set(turn.x / 3, turn.y / 3, turn.z / 2.5) };
});
/** The pilot's eye in the ship's own frame. */
const EYE = new THREE.Vector3(0, 0.75, -1.5);
/** How much light comes back off the walls of a place. */
const CLOSED: Record<SiteKind, number> = { wreck: 0.3, belt: 1, graveyard: 0.7, station: 0.4, canyon: 2.1 };
const NOTHING = new THREE.BufferGeometry();
const FIRE: RGB = [1, 0.56, 0.26], HOT: RGB = [1, 1, 1], ZERO = new THREE.Vector3();
const SHOT: Record<'pulse' | 'flak' | 'foe', RGB> = { pulse: [5.2, 3.6, 1.9], flak: [5, 2.5, 0.9], foe: [8.5, 1.5, 0.3] };
/** A spent case about 1 long, brass gone dark. */
function casing() {
  const f = new Forge(2), brass = { c: [0.4, 0.27, 0.11] as const, metal: 0.95, rough: 0.35, layer: 1 }, dark = { ...brass, c: [0.03, 0.027, 0.024] as const, metal: 0.4 };
  f.tube(vec(0, 0, -0.5), vec(0, 0, 0.36), 0.15, 0.15, 9, brass, { caps: false }); f.tube(vec(0, 0, 0.36), vec(0, 0, 0.5), 0.15, 0.11, 9, dark, { caps: false }); f.tube(vec(0, 0, 0.5), vec(0, 0, -0.4), 0.1, 0.13, 9, dark, { caps: false, inside: true }); f.tube(vec(0, 0, -0.56), vec(0, 0, -0.5), 0.17, 0.17, 9, brass);
  return toGeometry(f.done());
}
const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);
