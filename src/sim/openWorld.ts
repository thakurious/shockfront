import { Quaternion, Vector3 } from 'three';
import { pickOpenWeapon, rollWeaponSpec } from './arsenal';
import { ARRIVE, KIND, spawnEnemy } from './enemies';
import { HELM, Helm } from './helm';
import { shapeOf } from './rockShape';
import { Rng } from './rng';
import type { SectorDef, SectorKind } from './sectors';
import { ballsOf, distToHulk, KM, MM, REGIONS, rigAt, RING_THICK, Space, STAR, zoneOf, type Beacon, type Comet, type Pocket, type Region, type Planet, type RegionKind, type Rock, type Site } from './space';
import type { Asteroid, Enemy, EnemyType, HurtCause, Input, Slot, WeaponKind } from './types';
import { T } from '../tuning';
import { approach, World } from './world';

/** Numbers for open space, kept apart from the corridor game's. */
export const O = {
  /**
   * One drive, as fast as what's round it allows: a few km/s in among wreckage, 50,000 km/s in the open. `speed` is that ceiling;
   * `wind` where it starts from and `windRate` how fast it builds (doubling every second and a quarter). Near a world it gives
   * you `well` seconds to the ground, always; in a pocket of debris never more than `fouled`.
   */
  travel: { speed: (50000 * 1000) / 3, wind: 2200, windRate: 0.55, well: 7, fouled: 60000, ringFloor: 8000, spool: 1.3, spoolFight: 2.6, /** With a great ship close enough to foul the drive. */ spoolJammed: 6.5, jamRange: 1500, grip: 1.5, brake: 0.42, dropAt: 420, exitSpeed: 120, ambushAfter: 14 },
  /**
   * The front never stops and never gives up: the further ahead you get, the faster it closes, so running buys
   * minutes, not safety. Close in it's slower than you are, which is what makes staying a choice. Past `near` it comes
   * on at `far` of the gap a second: tens of thousands of km/s across the open system, as the real thing does.
   */
  front: { radius: 960 * MM, gap: 340 * MM, speed: 38, chase: 0.0125, near: 250 * KM, far: 0.06, perMinute: 0.02, burnRange: 170, riskFar: 6000, riskMid: 2400, riskNear: 800, heatFrom: 130 * KM, heatFull: 330 },
  wave: { speed: 3400, /** From far off a wave closes this share of what's left each second, so it always arrives. */ close: 0.12, first: 24, every: 46, spread: 16, push: 34 },
  fight: { hunt: 34, huntSpread: 14, budget: 2.1, perMinute: 0.34, maxAlive: 14, leash: 2600 },
  /** Named ships: when the first one finds you, how often after that, and how far you must run to lose one. */
  capital: { first: 9.5 * 60, every: 460, spread: 60, stand: [820, 1000], leash: 6500, mend: 1 },
  see: 330 * KM,
};

/** Who comes, once the run is old enough or deep enough into the star system. */
const FROM: Record<Exclude<EnemyType, 'capital'>, number> = { raider: 0, interceptor: 0.7, lancer: 2.0, sapper: 3.4, gunship: 3.8, hulk: 3.0, warden: 5.5 };
/** Each region has its own sort: minelayers where you can't see far, long guns where you can, heavies round the dead fleets. */
const LOCALS: Partial<Record<RegionKind, Partial<Record<EnemyType, number>>>> = {
  dust: { sapper: 2.6, interceptor: 1.5, lancer: 0.4 }, canyon: { sapper: 2.2, gunship: 1.5, lancer: 0.5 }, ice: { lancer: 2.4, interceptor: 1.4 }, rings: { lancer: 2, interceptor: 1.6 }, yard: { hulk: 2, warden: 2, gunship: 2.0 },
  plasma: { warden: 2.0, gunship: 1.6, lancer: 1.5 }, void: { lancer: 2.4, interceptor: 1.5, sapper: 0.35 },
};

const clamp = (x: number, most: number) => Math.max(-most, Math.min(most, x));
const a = new Vector3(), b = new Vector3(), c = new Vector3(), q = new Quaternion();
const sa = new Vector3(), sb = new Vector3(), sc = new Vector3();
const PLACE: SectorDef = { name: 'Open space', gain: '', risk: '', rocks: 0, wrecks: 0, guns: 0, ships: 1, hulks: 0.4, front: 1, score: 1, drive: 0, hull: 0 };
/** A run put away for later. Space itself needs only its seed; this is everything that has happened in it since. */
export interface SavedRun {
  v: 2; seed: number; rng: number; time: number; score: number; kills: number; rips: number; group: number; met: number;
  at: number[]; vel: number[]; quat: number[]; throttle: number; shield: number; hull: number; slots: (Slot | null)[];
  radius: number; waves: number[]; nextWave: number; hunt: number; nextCapital: number;
  /** How much of a fight was going on. It finds you again. */
  owed: number;
  found: string[]; armed: string[]; loose: { kind: WeaponKind; at: number[]; life: number; charge: number }[];
}
interface Solid extends Asteroid { rock: Rock | null }

/**
 * The same ship, guns, tether and enemies, in a space with no walls. Positions near the player stay small numbers;
 * `origin` says where that neighbourhood is, and moves along with you.
 */
export class OpenWorld extends World {
  readonly space: Space;
  readonly origin = new Vector3();
  /** Where the star was, and how far from there the front has come. */
  readonly star: Vector3;
  radius = O.front.radius;
  sites: Site[] = [];
  planets: Planet[] = [];
  /** Everywhere within a long burn that something was left. `pocket` is the one you're in. */
  pockets: Pocket[] = [];
  pocket: Pocket | null = null;
  comets: Comet[] = [];
  beacons: Beacon[] = [];
  strays: Rock[] = [];
  place: Site | null = null;
  /** The nearest regions, closest first. You're in the first. */
  regions: Region[] = [];
  /** Dynamic Coronal Mass Ejection solar squall state. */
  cme: { state: 'idle' | 'warn' | 'active'; timer: number; next: number } = { state: 'idle', timer: 0, next: 92 };
  /** >0 while the ship is sweeping through a pulsar beacon's radiation cone. */
  pulsarHit = 0;
  /** >0 while riding a planet or moon's orbital gravity-assist slingshot corridor (+35% tangent boost!). */
  slingshot = 0;
  /** Current radial orbital zone (1 inner scorched -> 4 heliopause frontier). */
  zone = 1;
  zoneName = 'Inner Scorched Belt';
  /** True once the player breaches the outer Heliopause Escape Gate! */
  escaped = false;
  private blockadeSent = false;
  private seen = '';
  travel: 'off' | 'spool' | 'on' = 'off';
  travelTime = 0;
  /** How fast the drive has wound itself up to. */
  private wound = 0;
  /** Distance of each pressure wave from the star. */
  waves: number[] = [];
  private nextWave = O.wave.first;
  private hunt = 40;
  /** The ship's attitude and everything that changes it. */
  readonly helm = new Helm();
  /** What the pilot feels, u/s² in the ship's frame: x right, y up, z back. */
  readonly felt = new Vector3();
  private kick = 0;
  private pending = 0;
  private scan = 0;
  private wasTravel = false;
  private readonly found = new Set<string>();
  private readonly armed = new Set<string>();
  /** Rocks already shattered by the supernova front so each breaks once into flying shrapnel. */
  private readonly shattered = new Set<Rock>();
  /** The place whose guard you're fighting. */
  private guarding: Site | null = null;
  private nextCapital = O.capital.first;
  /** Live dogfight telemetry so combat alignment & dizziness can be measured objectively. */
  readonly combat = {
    secs: 0, onTargetSecs: 0, overshoots: 0, rollRad: 0, deficitSum: 0, deficitN: 0,
    get tot() { return this.secs > 0 ? this.onTargetSecs / this.secs : 0; },
    get avgDeficit() { return this.deficitN > 0 ? this.deficitSum / this.deficitN : 0; },
  };
  private lastErrX = 0;
  private lastErrY = 0;
  private trackedId = 0;
  /** Flight-control options wired from settings (relative mouse & optional auto-roll). */
  controlMode: { relative: boolean; autoRoll: boolean } = { relative: false, autoRoll: false };

  constructor(seed = 1) {
    super(seed);
    this.space = new Space(seed);
    this.star = STAR.clone();
    this.enemies = []; this.bodies = []; this.events = []; this.gates = [];
    this.sector = 1;
    this.look(false);
  }

  /** Put the run away. */
  save(): SavedRun {
    const p = this.player, live = this.enemies.filter((e) => !e.dead), great = live.some((e) => e.capital);
    return {
      v: 2, seed: this.seed, rng: this.rng.state, time: this.time, score: this.score, kills: this.kills, rips: this.rips, group: this.group, met: this.met,
      at: this.abs(p.pos, a).toArray(), vel: p.vel.toArray(), quat: this.helm.quat.toArray(), throttle: this.helm.throttle, shield: p.shield, hull: p.hull, slots: p.slots.map((s) => s && { ...s }),
      radius: this.radius, waves: [...this.waves], nextWave: this.nextWave, hunt: this.hunt, nextCapital: great ? this.time + 25 : this.nextCapital,
      owed: live.reduce((n, e) => n + (e.capital ? 0 : KIND[e.type].cost), 0) || this.owed,
      found: [...this.found], armed: [...this.armed],
      loose: this.bodies.filter((o) => o.weapon && !o.dead && !o.bomb).map((o) => ({ kind: o.weapon!, at: this.abs(o.pos, a).toArray(), life: o.life, charge: o.charge })),
    };
  }

  /** Take it up again, exactly where it was. */
  static resume(s: SavedRun): OpenWorld {
    const w = new OpenWorld(s.seed), p = w.player;
    w.rng.state = s.rng;
    Object.assign(w, { time: s.time, score: s.score, kills: s.kills, rips: s.rips, group: s.group, met: s.met, radius: s.radius, waves: [...s.waves], nextWave: s.nextWave, nextCapital: s.nextCapital });
    w.hunt = s.owed ? 7 : Math.max(7, s.hunt);
    w.owed = s.owed;
    w.origin.fromArray(s.at);
    p.pos.set(0, 0, 0); p.vel.fromArray(s.vel).clampLength(0, O.travel.exitSpeed);
    p.shield = s.shield; p.hull = s.hull; p.slots = s.slots.map((x) => x && { ...x }) as typeof p.slots;
    w.helm.quat.fromArray(s.quat); if (Math.abs(w.helm.quat.lengthSq() - 1) > 1e-6) w.helm.quat.normalize(); w.helm.throttle = clamp(s.throttle, 1);
    for (const id of s.found) w.found.add(id);
    for (const id of s.armed) w.armed.add(id);
    for (const o of s.loose) w.addBody(o.kind, a.fromArray(o.at).sub(w.origin), b.set(0, 0, 0), 1.6, o.life, o.kind, o.charge);
    w.updateAim();
    w.look(false);
    for (const x of w.sites) x.visited = w.found.has(x.id);
    w.rng.state = s.rng;
    w.events = [];
    return w;
  }
  private owed = 0;

  /** Open space has no sectors; the base class only needs this not to build one. */
  override enterSector(_kind: SectorKind) { this.asteroids = []; }
  override get regionCooling() { return this.regions[0]?.genome.cooling ?? 1; }
  override get regionShieldRegen() { return this.regions[0]?.genome.shieldRegen ?? 1; }
  override get def(): SectorDef { return { ...PLACE, name: this.place?.name ?? PLACE.name }; }
  override get threat() { return Math.min(1, this.time / (25 * 60)); }
  override outside() { return -1e9; }
  override charge() {}
  protected override checkGates() {}

  abs(p: Vector3, out: Vector3) { return out.copy(p).add(this.origin); }
  override away(p: Vector3, out: Vector3) { return out.copy(p).add(this.origin).sub(this.star).normalize(); }
  override gapTo(p: Vector3) { return this.star ? Math.hypot(p.x + this.origin.x - this.star.x, p.y + this.origin.y - this.star.y, p.z + this.origin.z - this.star.z) - this.radius : 1e9; }
  gapAt(p: Vector3) { return p.distanceTo(this.star) - this.radius; }
  /** Real physical Time-To-Impact (seconds) before the expanding shockfront swallows a site. */
  siteTTI(s: Site): number { return this.frontEta(this.gapAt(s.pos)); }
  /**
   * How long until the front has come on this much further, if you stay where you are. From far off it closes by a share
   * of the distance each second, so dividing distance by speed says seventeen seconds for ever; this follows the curve.
   */
  frontEta(advance: number): number {
    if (advance <= 0) return 0;
    const f = O.front, m = 1 + f.perMinute * (this.time / 60), g = Math.max(0, this.gap), k = f.far * m;
    const close = (f.speed + f.chase * Math.min(g, f.near)) * m, long = Math.max(0, g - f.near), span = long + close / k;
    if (advance < long) return -Math.log(1 - advance / span) / k;
    return (long > 0 ? -Math.log(1 - long / span) / k : 0) + (advance - long) / Math.max(1, close);
  }
  /** Sites with <= 90s remaining enter CRITICAL SALVAGE state: overclocked weapons + bonus repair & score! */
  isCritical(s: Site): boolean { const t = this.siteTTI(s); return !s.gone && t > 0 && t <= 90; }
  /** Fraction of the vast star system crossed toward the outer Heliopause Escape Gate (0..1). */
  get escapeProgress(): number {
    const startDist = this.star.length();
    const curDist = this.abs(this.player.pos, sa).distanceTo(this.star);
    return Math.max(0, Math.min(1, (curDist - startDist) / Math.max(1, this.space.starGenome.escapeDist - startDist)));
  }
  override get burnRange() { return O.front.burnRange; }
  override get frontSpeed() { const f = O.front, g = Math.max(0, this.gap); return (f.speed + f.chase * Math.min(g, f.near) + f.far * Math.max(0, g - f.near)) * (1 + f.perMinute * (this.time / 60)); }
  /** True when a planet stands between you and the dying star, shielding you in its leeward shadow cone. */
  get sheltered(): boolean {
    const p = this.abs(this.player.pos, sa), toStar = sb.subVectors(this.star, p), dStar = toStar.length();
    if (dStar < 1) return false;
    toStar.divideScalar(dStar);
    for (const w of this.planets) {
      if (this.gapAt(w.pos) < -w.radius * 2.5) continue;
      sc.subVectors(w.pos, p);
      const along = sc.dot(toStar);
      if (along <= 0 || along >= dStar || along > w.radius * 8) continue;
      const perpSq = sc.lengthSq() - along * along;
      if (perpSq < (w.radius * 1.05) ** 2) return true;
    }
    return false;
  }
  /** Distances here span five orders of magnitude, so closeness is felt on a log scale. A planet's shadow cuts the heat. */
  override get heat() {
    const f = O.front, raw = Math.min(1, Math.max(0, 1 - Math.log(Math.max(1, this.gap) / f.heatFull) / Math.log(f.heatFrom / f.heatFull)));
    return this.sheltered ? raw * 0.32 : raw;
  }
  override get risk() { const g = this.gap, f = O.front; return 1 + Number(g < f.riskFar) + Number(g < f.riskMid) + Number(g < f.riskNear); }

  /** Named ships met so far. */
  met = 0;

  override step(input: Input, dt: number) {
    this.space.advance(this.time, this.planets);
    this.updateTravel(input, dt);
    this.wasTravel = !!input.travel;
    const busy = this.travel === 'on';
    super.step(busy ? { ...input, fire: [false, false, false, false], tether: false, dash: false, drift: false } : input, dt);
    // Big guns push the ship round as well as back.
    for (const e of this.events) if ((e.t === 'flak' || e.t === 'rail') && e.owner === 0) this.helm.rate.x += e.t === 'rail' ? 0.3 * e.power : 0.16;
    if (!this.player.dead && !busy) this.measureCombat(dt);
    if ((this.scan -= dt) <= 0) { this.scan = 0.25; this.look(); }
    if (this.player.pos.lengthSq() > 2400 ** 2) this.recentre();
  }

  /** Track objective dogfight metrics: Time-on-Target %, Angular Deficit Ratio, PIO Overshoots, and Roll per Kill. */
  private measureCombat(dt: number) {
    const p = this.player;
    let near: Enemy | null = null, bestD = 480;
    for (const e of this.enemies) {
      if (e.dead || e.capital) continue;
      const d = e.pos.distanceTo(p.pos);
      if (d < bestD) { bestD = d; near = e; }
    }
    if (!near) { this.trackedId = 0; return; }
    const m = this.combat;
    m.secs += dt;
    m.rollRad += Math.abs(this.helm.rate.z) * dt;
    a.subVectors(near.pos, p.pos);
    const d = Math.max(1, a.length()), dir = a.divideScalar(d);
    if (dir.dot(this.aim) > Math.cos(12 * Math.PI / 180)) m.onTargetSecs += dt;
    // Enemy perpendicular angular velocity around player vs player's available yaw/pitch turn authority.
    b.subVectors(near.vel, p.vel);
    const radial = b.dot(dir);
    b.addScaledVector(dir, -radial);
    const omegaEnemy = b.length() / d;
    const playerTurn = HELM.rate.yaw * (p.drifting ? HELM.sliding : 0.85);
    m.deficitSum += omegaEnemy / Math.max(0.1, playerTurn);
    m.deficitN++;
    // Count sign-flips of tracking error on the same target (Pilot-Induced Oscillation detector).
    const ex = dir.dot(this.right), ey = dir.dot(this.up);
    if (this.trackedId === near.id) {
      if ((this.lastErrX > 0.04 && ex < -0.04) || (this.lastErrX < -0.04 && ex > 0.04)) m.overshoots++;
      if ((this.lastErrY > 0.04 && ey < -0.04) || (this.lastErrY < -0.04 && ey > 0.04)) m.overshoots++;
    } else { this.trackedId = near.id; }
    this.lastErrX = ex; this.lastErrY = ey;
  }

  // ---- Getting around ----

  override get heavy() { return true; }

  protected override steer(input: Input, dt: number) {
    const p = this.player, h = this.helm;
    h.steer(-input.dYaw, input.dPitch, input.roll ?? 0, p.vel.length(), {
      sliding: p.drifting || this.tether.mode === 'swing',
      travel: this.travel === 'on',
      relative: this.controlMode.relative,
      autoRoll: this.controlMode.autoRoll,
    }, dt);
    if (input.throttle !== undefined) h.throttle = clamp(input.throttle, 1); else if (this.travel !== 'on') h.lever(input.forward, dt);
  }

  /** Point the ship somewhere at once, hands off. */
  face(yaw: number, pitch: number) { this.helm.face(yaw, pitch); this.updateAim(); }

  override updateAim() {
    // The base class asks once before this ship has a helm.
    if (!this.helm) { super.updateAim(); return; }
    const { quat, stick } = this.helm, p = this.player, l = HELM.lead;
    this.fwd.set(0, 0, -1).applyQuaternion(quat); this.right.set(1, 0, 0).applyQuaternion(quat); this.up.set(0, 1, 0).applyQuaternion(quat);
    // The guns follow the pilot's hand; the nose is on its way there.
    this.aim.copy(this.fwd).addScaledVector(this.right, Math.tan(stick.x * l.x)).addScaledVector(this.up, Math.tan(stick.y * l.y)).normalize();
    this.eye.copy(p.pos).addScaledVector(this.up, 3.4);
    p.yaw = Math.atan2(-this.fwd.x, -this.fwd.z); p.pitch = Math.asin(clamp(this.fwd.y, 1));
  }

  /** Keep the aim on the target. The ship rolls and pulls after it by itself, and the stick centres as the nose arrives. */
  override steerTo(out: Input, dir: Vector3, missX: number, missY: number, most: number, gain: number) {
    const s = this.helm.stick, l = HELM.lead, x = dir.dot(this.right), y = dir.dot(this.up), z = dir.dot(this.fwd), side = Math.hypot(x, y) || 1, off = Math.atan2(side, z);
    let sx = ((x / side) * off - missX) / l.x, sy = ((y / side) * off + missY) / l.y;
    const far = Math.hypot(sx, sy);
    if (far > 1) { sx /= far; sy /= far; }
    out.dYaw = clamp(-(sx - s.x) * HELM.throw * gain, most);
    out.dPitch = clamp((sy - s.y) * HELM.throw * gain, most);
  }

  override hurtPlayer(amount: number, from: Vector3, cause: HurtCause) {
    const p = this.player, was = p.shield + p.hull * 1000;
    super.hurtPlayer(amount, from, cause);
    if (p.shield + p.hull * 1000 !== was && cause !== 'front') this.jolt(from, Math.min(1.1, 0.2 + amount * 0.016) * (p.shield > 0 ? 0.6 : 1));
  }
  private jolt(from: Vector3, much: number) { this.helm.jolt(a.subVectors(from, this.player.pos).normalize().applyQuaternion(q.copy(this.helm.quat).invert()), much); }

  private updateTravel(input: Input, dt: number) {
    const p = this.player, t = O.travel, press = !!input.travel && !this.wasTravel;
    if (p.dead) { this.travel = 'off'; return; }
    if (press) {
      if (this.travel === 'off') { this.setTravel('spool'); if (this.tether.mode === 'swing') this.tether.mode = 'idle'; } else this.setTravel('off');
    }
    if (this.travel === 'off') return;
    this.travelTime += dt;
    if (this.travel === 'spool') {
      const near = this.enemies.some((e) => !e.dead && e.pos.distanceToSquared(p.pos) < 520 ** 2);
      if (this.travelTime > (this.jammed ? t.spoolJammed : near ? t.spoolFight : t.spool)) this.setTravel('on');
    }
  }

  /** A great ship nearby makes the burn slow to light. */
  get jammed() { return this.enemies.some((e) => !!e.hull && !e.dead && e.pos.distanceTo(this.player.pos) < O.travel.jamRange); }

  private setTravel(state: 'off' | 'spool' | 'on', why: 'you' | 'near' | 'hit' | 'ambush' = 'you') {
    if (this.travel === 'on' && state === 'off') this.player.vel.setLength(Math.min(this.player.vel.length(), O.travel.exitSpeed));
    this.travel = state;
    this.travelTime = 0;
    this.wound = 0;
    this.emit({ t: 'travel', state, why });
  }

  protected override updateFlight(input: Input, dt: number) {
    const p = this.player, was = b.copy(p.vel).clone();
    p.grace = Math.max(0, p.grace - dt);
    p.dashCd = Math.max(0, p.dashCd - dt);
    if (this.travel === 'on') this.cross(dt); else this.thrust(input, dt);
    // Swinging close round a world with the drive lit, it throws you on: up to a third faster while you skim it.
    this.slingshot = Math.max(0, this.slingshot - dt * 2.5);
    if (!p.dead && this.travel === 'on') {
      const absP = this.abs(p.pos, sa), speed = p.vel.length() || 1;
      for (const w of this.planets) {
        if (w.gone) continue;
        const dist = sb.subVectors(w.pos, absP).length();
        if (dist < w.radius * 1.03 || dist > w.radius * 2.45) continue;
        const tang = 1 - Math.abs(p.vel.dot(sb) / (dist * speed));
        if (tang > 0.55) this.slingshot = Math.max(this.slingshot, Math.min(1, (1 - (dist - w.radius * 1.03) / (w.radius * 1.42)) * tang * 1.35));
      }
    }
    p.pos.addScaledVector(p.vel, dt);
    // Nobody flies into a world: the air, or the gas, is as hard as rock at these speeds.
    if (!p.dead) {
      const absP = this.abs(p.pos, sa);
      for (const w of this.planets) {
        const floor = floorOf(w), dist = sb.subVectors(absP, w.pos).length();
        if (w.gone || dist >= floor) continue;
        sb.divideScalar(dist || 1);
        p.pos.addScaledVector(sb, floor - dist);
        const into = -p.vel.dot(sb);
        if (into > 0) { p.vel.addScaledVector(sb, into * 1.3); if (into > 30) this.hurtPlayer(into * 0.3, sc.copy(p.pos).addScaledVector(sb, -10), 'rock'); }
      }
    }
    const hits = this.events.length;
    this.bumpRocks();
    this.bumpHulls();
    for (const e of this.events.slice(hits)) if (e.t === 'impact') this.jolt(e.pos, Math.min(1.4, was.length() * 0.02));
    this.felt.subVectors(p.vel, was).divideScalar(Math.max(dt, 1e-4)).applyQuaternion(q.copy(this.helm.quat).invert());
  }

  /** Great ships are as solid as rocks, and moving. */
  private bumpHulls() {
    const p = this.player;
    for (const e of this.enemies) for (const h of e.hull ?? []) {
      a.subVectors(p.pos, h.world);
      const d = a.length(), min = h.r + 1.6;
      if (d >= min) continue;
      a.divideScalar(d || 1);
      p.pos.copy(h.world).addScaledVector(a, min);
      const into = -c.subVectors(p.vel, e.vel).dot(a);
      if (into <= 0) continue;
      p.vel.addScaledVector(a, into * 1.4);
      this.emit({ t: 'spark', pos: p.pos.clone().addScaledVector(a, -1.6), dir: a.clone(), kind: 'hull' });
      if (into > 38) this.hurtPlayer(into * 0.28, h.world, 'rock');
    }
  }

  /** Fighting speed. The computer fires the thrusters to bring the ship's path round to its nose, as hard as they can and no harder. */
  private thrust(input: Input, dt: number) {
    const p = this.player, h = this.helm, H = HELM, swinging = this.tether.mode === 'swing', side = input.strafe, rise = input.rise ?? 0;
    if (input.dash && !this.prev.dash && p.dashCd <= 0) {
      p.dashDir.copy(this.fwd).multiplyScalar(input.forward).addScaledVector(this.right, side).addScaledVector(this.up, rise);
      if (p.dashDir.lengthSq() < 0.01) p.dashDir.copy(this.fwd);
      p.dashDir.normalize();
      p.dashTime = H.boost.time;
      p.dashCd = H.boost.cooldown;
      this.emit({ t: 'dash', pos: p.pos.clone(), dir: p.dashDir.clone() });
    }
    if (input.drift && !p.drifting) this.emit({ t: 'driftStart' });
    if (!input.drift && p.drifting) {
      // Coming out of a slide, the main engine burns the whole charge along the nose.
      if (p.driftCharge > 0.3) { this.kick = p.driftCharge; this.emit({ t: 'driftKick', power: p.driftCharge }); }
      p.driftCharge = 0;
    }
    p.drifting = input.drift;

    const v = p.vel, along = v.dot(this.fwd), across = v.dot(this.right), above = v.dot(this.up);
    h.shove.set(0, 0, 0);
    if (p.dashTime > 0) {
      p.dashTime -= dt;
      const speed = v.dot(p.dashDir);
      if (speed < H.boost.most) v.addScaledVector(p.dashDir, Math.min(H.push.boost * dt, H.boost.most - speed));
      return;
    }
    if (p.drifting || swinging) {
      // Computer off: you keep the way you had, and the nose is free.
      if (p.drifting) p.driftCharge = Math.min(1, p.driftCharge + dt / H.kick.charge);
      v.addScaledVector(this.fwd, input.forward * H.push.slide * dt).addScaledVector(this.right, side * H.push.side * dt).addScaledVector(this.up, rise * H.push.side * dt);
      h.shove.set(side, rise, -input.forward);
      return;
    }
    const full = h.throttle >= 0 ? h.throttle * H.speed.full : h.throttle * H.speed.reverse, kicking = this.kick > 0;
    let push = clamp((full - along) * 2.2, full > along ? H.push.main : H.push.retro);
    // Speed from a boost or a swing is worth keeping: it's only braked away gently, unless you're holding the brake.
    if (push < 0 && along > H.speed.full && input.forward >= 0) push = Math.max(push, -0.35 * (along - full));
    if (kicking) { push = (H.kick.speed * this.kick) / H.kick.time + H.push.main * 0.4; if ((this.kick -= dt / H.kick.time) < 0) this.kick = 0; }
    const grip = H.push.side * (kicking ? 2.4 : 1), sx = clamp((side * H.speed.side - across) * 2.4, grip), sy = clamp((rise * H.speed.side - above) * 2.4, grip);
    v.addScaledVector(this.fwd, push * dt).addScaledVector(this.right, sx * dt).addScaledVector(this.up, sy * dt);
    h.shove.set(sx / grip, sy / grip, push < 0 ? -push / H.push.retro : 0);
  }

  /** The drive: one enormous push along the nose, as hard as the space ahead allows. */
  private cross(dt: number) {
    const p = this.player, t = O.travel, room = this.room(true);
    p.drifting = false; p.driftCharge = 0;
    this.helm.shove.set(0, 0, 0);
    // Slow down in proportion to what's ahead, so you always arrive instead of crashing.
    const want = Math.min(t.speed, Math.max(90, room * t.brake)) * Math.min(1, 0.12 + this.travelTime * 0.45) * (1 + 0.35 * this.slingshot);
    const top = (this.wound = Math.min(want, Math.max(this.wound, t.wind) * Math.exp(dt * t.windRate)));
    p.vel.lerp(a.copy(this.fwd).multiplyScalar(top), approach(p.vel.length() > top ? 4 : t.grip, dt));
    // Braking is for what's ahead. Dropping out is for what's near: come within reach of a place, from any side, and you've arrived.
    if ((room < t.dropAt || this.room() < t.dropAt) && this.travelTime > 0.6) this.setTravel('off', 'near');
  }

  /**
   * How much room there is: the distance to the nearest thing worth not hitting, in the measure the drive brakes by.
   * Wreckage counts at its real distance. A world counts for less, a pocket of debris never more than a little, so you come down
   * on a world over `well` seconds whatever its size and can't go through a pocket faster than you could see what's in it.
   */
  room(ahead = false): number {
    const p = this.abs(this.player.pos, c), t = O.travel, ease = 1 / (t.well * t.brake), fwd = this.fwd;
    // With the drive lit, what matters is what you are flying at. A rock abeam is four times as far away as it looks, one astern further still:
    // so passing a field doesn't make the drive stammer, and pointing at it still stops you.
    const aside = (x: number, y: number, z: number, d: number) => { if (!ahead || d <= 0) return d; const k = 1 - (x * fwd.x + y * fwd.y + z * fwd.z) / (Math.hypot(x, y, z) || 1); return d * Math.min(9, 1 + 3 * k * k); };
    let d = 1e12;
    for (const s of this.sites) {
      if (s.gone || p.distanceTo(s.pos) - s.radius > d) continue;
      b.subVectors(p, s.pos);
      for (const r of s.rocks) if (r.radius > 14) d = Math.min(d, aside(r.pos.x - b.x, r.pos.y - b.y, r.pos.z - b.z, r.pos.distanceTo(b) - r.radius));
      for (const h of s.hulks) d = Math.min(d, distToHulk(b, h));
    }
    for (const w of this.planets) {
      if (w.gone) continue;
      const far = w.pos.distanceTo(p);
      d = Math.min(d, (far - floorOf(w)) * ease);
      if (!w.ring || far > w.radius * w.ringOut * 2) continue;
      // The rings: a sheet you can skim as low as you dare, and only crawl through.
      b.subVectors(p, w.pos);
      const h = b.dot(w.axis), flat = Math.sqrt(Math.max(0, b.lengthSq() - h * h));
      d = Math.min(d, Math.max(t.ringFloor, Math.hypot(Math.max(0, Math.abs(h) - RING_THICK / 2), Math.max(0, w.ringIn * w.radius - flat, flat - w.ringOut * w.radius)) * ease));
    }
    for (const k of this.pockets) d = Math.min(d, t.fouled + Math.max(0, k.pos.distanceTo(p) - k.radius) * ease);
    return Math.max(0, d);
  }

  /** Keep the player near zero, where numbers are precise. Everything loose moves together, so nothing seems to happen. */
  private recentre() {
    const p = this.player, by = p.pos.clone().negate(), t = this.tether;
    this.origin.sub(by);
    p.pos.set(0, 0, 0);
    this.eye.add(by);
    for (const e of this.enemies) { e.pos.add(by); for (const m of e.modules) m.world.add(by); for (const h of e.hull ?? []) h.world.add(by); }
    for (const x of [...this.bodies, ...this.shots, ...this.mines, ...this.asteroids]) x.pos.add(by);
    t.tip.add(by);
    if (t.mode === 'swing' && !t.enemy) t.anchor.add(by);
    this.emit({ t: 'shift', by });
  }

  // ---- What's around ----

  /** Work out what exists here. Runs a few times a second. */
  private look(live = true) {
    const at = this.abs(this.player.pos, new Vector3());
    this.sites = this.space.sitesNear(at, O.see);
    this.planets = this.space.planetsNear(at);
    this.space.advance(this.time, this.planets);
    this.pockets = this.space.pocketsNear(at, 6000 * MM);
    this.pocket = this.pockets.find((k) => k.pos.distanceTo(at) < k.radius) ?? null;
    this.comets = this.space.cometsNear(at);
    this.beacons = this.space.beaconsNear(at);
    this.regions = this.space.regionsNear(at);
    const [land] = this.regions;
    if (land.id !== this.seen) { if (this.seen) this.emit({ t: 'region', name: land.name, kind: land.kind }); this.seen = land.id; }
    for (const s of this.sites) {
      if (!s.visited && this.found.has(s.id)) s.visited = true;
      if (!s.gone && this.gapAt(s.pos) < 0) { s.gone = true; if (live && this.found.has(s.id)) this.emit({ t: 'taken', name: s.name, world: false, pos: s.pos.clone(), radius: s.radius }); }
    }
    for (const w of this.planets) {
      const gap = this.gapAt(w.pos);
      if (!w.gone && gap < w.radius * 0.75) {
        w.gone = true;
        if (live) {
          this.emit({ t: 'taken', name: w.kind === 'giant' ? 'A world' : 'A moon', world: true, pos: w.pos.clone(), radius: w.radius });
          // Worlds actively struck nearby throw off a secondary shock wave you physically feel.
          const dist = w.pos.distanceTo(at);
          if (gap > -w.radius * 1.5 && dist < w.radius * 8 && this.waves.length < 4) this.waves.push(this.radius);
        }
      }
    }
    for (const cm of this.comets) if (!cm.gone && this.gapAt(cm.pos) < 0) cm.gone = true;
    for (const bc of this.beacons) if (!bc.gone && this.gapAt(bc.pos) < 0) bc.gone = true;

    const here = this.sites.filter((s) => !s.gone && s.pos.distanceTo(at) < s.radius + 700).sort((x, y) => x.pos.distanceTo(at) - y.pos.distanceTo(at))[0] ?? null;
    if (here && here !== this.place) this.arrive(here);
    this.place = here;

    const solids: Solid[] = [], reach = 1900;
    const add = (r: Rock, base: Vector3 | null) => {
      a.copy(r.pos); if (base) a.add(base);
      if (this.gapAt(a) < -r.radius) return;
      a.sub(this.origin);
      if (a.distanceTo(this.player.pos) - r.radius > reach) return;
      solids.push({ pos: a.clone(), radius: r.radius * 0.8, variant: r.variant, quat: r.quat, rock: r });
    };
    for (const s of this.sites) {
      if (s.gone || s.pos.distanceTo(at) > s.radius + reach + 800) continue;
      for (const r of s.rocks) add(r, s.pos);
      for (const h of s.hulks) {
        c.copy(s.pos).add(h.pos).sub(this.origin);
        if (c.distanceTo(this.player.pos) - h.length > reach) continue;
        for (const ball of ballsOf(h)) {
          a.copy(ball.at).applyQuaternion(h.quat).add(c);
          if (a.distanceTo(this.player.pos) - ball.r < reach) solids.push({ pos: a.clone(), radius: ball.r, variant: -1, quat: h.quat, rock: null });
        }
      }
      s.rigs.forEach((_, i) => {
        const m = rigAt(s, i);
        for (const x of [-72, -24, 24, 72]) { a.set(x, 22, 0).multiplyScalar(m.size).applyQuaternion(m.quat).add(m.at).add(s.pos).sub(this.origin); if (a.distanceTo(this.player.pos) < reach) solids.push({ pos: a.clone(), radius: 31 * m.size, variant: -1, quat: m.quat, rock: null }); }
      });
      for (const o of s.scrap) if (o.size > 4) { a.copy(s.pos).add(o.pos).sub(this.origin); if (a.distanceTo(this.player.pos) < 700) solids.push({ pos: a.clone(), radius: o.size * 0.7, variant: -1, quat: o.quat, rock: null }); }
    }
    // Loose rocks are only there at fighting speed; at travel speed they'd be a wall of noise.
    this.strays = this.travel === 'on' ? [] : [...this.space.strays(at, 1300), ...this.space.ringRocks(at, 1300, this.planets)].filter((r) => !this.sites.some((s) => s.pos.distanceTo(r.pos) < s.radius) && this.gapAt(r.pos) > 0);
    for (const r of this.strays) add(r, null);
    this.asteroids = solids;
  }

  protected override surface(s: Asteroid, p: Vector3): number {
    const rock = (s as Solid).rock;
    if (!rock) return s.radius;
    a.subVectors(p, s.pos).normalize().applyQuaternion(q.copy(rock.quat).invert());
    return shapeOf(rock.variant)(a) * rock.radius;
  }

  private arrive(s: Site) {
    if (this.found.has(s.id)) return;
    this.found.add(s.id);
    s.visited = true;
    this.pending = 2.2;
    this.emit({ t: 'place', name: s.name, kind: s.scenario ?? s.kind });
    if (!this.armed.has(s.id)) {
      this.armed.add(s.id);
      const critical = this.isCritical(s);
      const rGun = new Rng((this.seed ^ Math.imul(s.guns.length + 13, 0x9e3779b1) ^ s.name.charCodeAt(0) * 7919) >>> 0);
      s.guns.forEach((g, i) => {
        const kind = pickOpenWeapon('salvage', rGun);
        const spec = rollWeaponSpec(kind, (this.seed + i * 4099 + s.pos.x | 0) >>> 0, critical || i === 0);
        this.addBody(kind, a.copy(s.pos).add(g).sub(this.origin), b.set(0, 0, 0), 1.6, 1e9, kind, critical ? 1.0 : 0.72, spec);
      });
      // Critical-countdown salvage sites reward bold divers with an extra overclocked prototype weapon!
      if (critical) {
        const proto = pickOpenWeapon('salvage', rGun);
        const spec = rollWeaponSpec(proto, (this.seed ^ 0x77c123) >>> 0, true);
        this.addBody(proto, a.copy(s.pos).sub(this.origin), b.set(0, 0, 0), 1.7, 1e9, proto, 1.0, spec);
      }
    }
  }

  // ---- The front ----

  protected override frontContact(dt: number) {
    // Rocks swallowed near you shatter violently once, hurling superheated shrapnel ahead of the wall.
    for (const r of this.asteroids) {
      const rock = (r as Solid).rock;
      if (!rock || this.shattered.has(rock)) continue;
      if (this.gapTo(r.pos) <= r.radius * 0.45 && r.pos.distanceTo(this.player.pos) < 1500) {
        this.shattered.add(rock);
        this.emit({ t: 'impact', pos: r.pos.clone(), radius: Math.min(10, Math.max(2.5, r.radius * 0.35)) });
        const out = this.away(r.pos, a).clone();
        const lead = Math.max(r.radius * 0.75, 12 - this.gapTo(r.pos));
        const count = r.radius > 16 ? 3 : 2;
        for (let k = 0; k < count; k++) {
          const dir = this.randomDir(b).multiplyScalar(0.45).add(out).normalize();
          const speed = 65 + this.rng.next() * 70;
          const pos = r.pos.clone().addScaledVector(out, lead).addScaledVector(dir, r.radius * 0.35);
          this.addBody('chunk', pos, dir.multiplyScalar(speed), Math.min(4.2, 1.4 + r.radius * 0.08), 14, null, 0);
        }
      }
    }
    // Exposed near the naked supernova wall: feel real radiation pushback & thermal turbulence.
    // Slip into a planet's dark umbra shadow and the buffeting drops to eerie dead calm.
    if (!this.player.dead && this.travel !== 'on' && !this.sheltered && this.heat > 0.55) {
      const k = (this.heat - 0.55) / 0.45;
      const push = k * k * 28;
      this.player.vel.addScaledVector(this.away(this.player.pos, a), push * dt);
      const buff = k * k * 0.24 * dt;
      this.helm.rate.x += Math.sin(this.time * 13.7) * buff;
      this.helm.rate.y += Math.cos(this.time * 17.3) * buff;
    }
    super.frontContact(dt);
  }

  /** True when close behind an asteroid, hulk, canyon wall, or planet umbra that shields against CME squalls. */
  get cmeCovered(): boolean {
    if (this.sheltered || this.place?.kind === 'canyon') return true;
    const toStar = sb.subVectors(this.star, this.abs(this.player.pos, sa)).normalize();
    for (const r of this.asteroids) {
      if (r.radius < 12) continue;
      sc.subVectors(r.pos, this.player.pos);
      const along = sc.dot(toStar);
      if (along > 0 && along < r.radius * 6.5) {
        const miss = sc.addScaledVector(toStar, -along).length();
        if (miss < r.radius * 1.05) return true;
      }
    }
    return false;
  }

  protected override updateFront(dt: number) {
    const w = O.wave;
    this.radius += this.frontSpeed * dt;
    const at = this.radius + this.gap;
    // Orbital Zone progression + Heliopause Escape Gate blockade & victory!
    if (!this.player.dead) {
      const absP = this.abs(this.player.pos, sa);
      const zInfo = zoneOf(absP.distanceTo(this.star));
      if (zInfo.zone !== this.zone) {
        this.zone = zInfo.zone;
        this.zoneName = zInfo.name;
        this.emit({ t: 'zone', zone: zInfo.zone, name: zInfo.name });
      }
      const gateDist = absP.distanceTo(this.space.escapeGate.pos);
      if (!this.blockadeSent && gateDist < 60 * KM && this.travel === 'off') {
        this.blockadeSent = true;
        this.challenge();
      }
      if (!this.escaped && gateDist < this.space.escapeGate.radius) {
        this.escaped = true;
        const bonus = this.addScore(10000);
        this.player.shield = T.player.shield;
        this.mend(T.player.hull);
        this.emit({ t: 'escaped', system: this.space.starGenome.name, time: this.time, score: bonus });
      }
    }
    // Ionized plasma biome passive shield boost
    if (!this.player.dead && this.regionShieldRegen > 1 && this.player.shield < T.player.shield && this.player.grace <= 0) {
      this.player.shield = Math.min(T.player.shield, this.player.shield + 6.5 * (this.regionShieldRegen - 1) * dt);
    }
    // Dynamic telegraphed CME solar squalls (warn 10s -> active 6s -> cooldown)
    if (!this.player.dead && this.time > 25) {
      if (this.cme.state === 'idle') {
        if ((this.cme.next -= dt) <= 0) { this.cme.state = 'warn'; this.cme.timer = 10; }
      } else if (this.cme.state === 'warn') {
        if ((this.cme.timer -= dt) <= 0) { this.cme.state = 'active'; this.cme.timer = 6; }
      } else {
        if (!this.cmeCovered && this.travel !== 'on') {
          this.player.shield = Math.max(0, this.player.shield - 6.5 * dt);
        }
        if ((this.cme.timer -= dt) <= 0) { this.cme.state = 'idle'; this.cme.next = 85 + this.rng.range(0, 40); }
      }
    }
    // Rotating pulsar/magnetar beacon sweeping beams
    this.pulsarHit = Math.max(0, this.pulsarHit - dt * 3);
    if (!this.player.dead && this.beacons.length) {
      const absP = this.abs(this.player.pos, sa);
      for (const bc of this.beacons) {
        if (bc.gone) continue;
        const rel = sb.subVectors(absP, bc.pos);
        const dist = rel.length();
        if (dist > bc.reach || dist < 1) continue;
        const ref = Math.abs(bc.axis.y) > 0.9 ? sc.set(1, 0, 0) : sc.set(0, 1, 0);
        const u = a.crossVectors(ref, bc.axis).normalize();
        const v = b.crossVectors(bc.axis, u);
        const ang = bc.phase + this.time * bc.rate;
        const beamDir = u.multiplyScalar(Math.cos(ang)).addScaledVector(v, Math.sin(ang)).normalize();
        const align = Math.abs(rel.divideScalar(dist).dot(beamDir));
        if (align > 0.988) {
          this.pulsarHit = 1;
          this.player.shield = Math.max(0, this.player.shield - 10 * dt);
        }
      }
    }
    if ((this.nextWave -= dt) <= 0) {
      this.nextWave = (w.every + this.rng.range(-w.spread, w.spread)) * (1 - 0.45 * this.heat);
      this.waves.push(this.radius);
      this.emit({ t: 'wave', hit: false, power: this.heat });
    }
    this.waves = this.waves.map((r) => {
      const next = r + (this.frontSpeed + w.speed + w.close * Math.max(0, at - r)) * dt;
      if (r < at && next >= at && !this.player.dead) {
        const rawPower = 0.35 + 0.65 * this.heat;
        const cover = this.sheltered ? 0.25 : this.place?.kind === 'canyon' ? 0.45 : 1;
        const power = rawPower * cover;
        const pushDir = this.away(this.player.pos, a);
        this.player.vel.addScaledVector(pushDir, w.push * power);
        for (const e of this.enemies) e.vel.addScaledVector(pushDir, w.push * rawPower * 0.8);
        for (const o of this.bodies) if (!o.held) o.vel.addScaledVector(pushDir, w.push * rawPower);
        this.emit({ t: 'wave', hit: true, power });
      }
      return next;
    }).filter((r) => r < at + 260 * KM);
    this.frontContact(dt);
  }

  // ---- Who's after you ----

  protected override updateGroups(dt: number) {
    if (this.player.dead) return;
    const f = O.fight, minutes = this.time / 60;
    this.sector = 1 + Math.floor(minutes / 2.5);
    for (const e of this.enemies) {
      if (e.pos.distanceTo(this.player.pos) < (e.hull ? O.capital.leash : f.leash) || e.age < ARRIVE.time) continue;
      e.dead = true;
      if (e.capital) this.emit({ t: 'capital', ship: e.capital, state: 'gone', mended: 0 });
    }
    // The last of a guard gone, and you still here: the place is yours, stores and all.
    if (this.guarding && !this.enemies.some((e) => !e.dead)) {
      if (this.place === this.guarding) {
        const critical = this.isCritical(this.guarding);
        if (critical) { this.addScore(1200); this.player.shield = T.player.shield; }
        this.emit({ t: 'cleared', name: this.guarding.name, mended: this.mend(critical ? 2 : 1), critical });
      }
      this.guarding = null;
    }
    for (const o of this.bodies) if (o.pos.distanceTo(this.player.pos) > 6000 && !o.held) o.dead = true;
    if (this.travel === 'on') {
      // Hunters can pull you out of a long burn, but never in the first moments of one.
      // Out in the open at full speed there's little that can catch you.
      if (minutes > 2.5 && this.travelTime > O.travel.ambushAfter && this.room() > 4000 && (this.hunt -= dt * (this.pocket ? 0.8 : 0.25)) <= 0) {
        this.setTravel('off', 'ambush');
        this.send(f.budget + f.perMinute * minutes);
      }
      return;
    }
    if (this.place && this.pending > 0 && (this.pending -= dt) <= 0) { // A place worth having is never held by one ship.
      this.send(Math.max(2, this.place.guard * (1 + minutes * 0.14))); this.guarding = this.place; return; }
    if (this.time > this.nextCapital && this.travel === 'off' && this.challenge()) return;
    if ((this.hunt -= dt) > 0) return;
    this.send(this.owed || f.budget + f.perMinute * minutes);
    this.owed = 0;
  }

  private send(budget: number) {
    const f = O.fight;
    this.hunt = (f.hunt + this.rng.range(-f.huntSpread, f.huntSpread)) * (this.regions[0]?.genome.quiet ?? REGIONS[this.regions[0].kind].quiet);
    this.group++;
    this.emit({ t: 'group', n: this.group });
    let n = this.enemies.length;
    // While a great ship is on you, whoever else turns up comes in ones and twos.
    if (this.enemies.some((e) => e.capital)) budget = Math.min(budget * 0.4, 3);
    budget = Math.max(1, budget);
    while (budget >= 1 && n < f.maxAlive) {
      const type = this.pick(budget);
      this.placeEnemy(type);
      budget -= KIND[type].cost;
      n++;
    }
  }

  /** Raiders & Interceptors make up the numbers; deeper orbital zones escalate into Gunships, Wardens, and Hulks! */
  private pick(budget: number): EnemyType {
    const minutes = this.time / 60 + (this.zone - 1) * 1.4, local = LOCALS[this.regions[0].kind] ?? {};
    const most = { interceptor: 3, lancer: 3, sapper: 2, gunship: 2, hulk: 3, warden: 2 } as Record<EnemyType, number>;
    const odds: [EnemyType, number][] = [['raider', 2.8 / (1 + minutes * 0.05)]];
    for (const k of ['interceptor', 'lancer', 'sapper', 'gunship', 'hulk', 'warden'] as const) {
      const have = this.enemies.reduce((n, e) => n + Number(e.type === k && !e.dead), 0);
      if (minutes < FROM[k] || budget < KIND[k].cost - 1 || have >= most[k] || (k === 'warden' && !this.enemies.length)) continue;
      odds.push([k, (local[k] ?? 1) * Math.min(1, 0.42 + (minutes - FROM[k]) * 0.16)]);
    }
    let roll = this.rng.next() * odds.reduce((n, o) => n + o[1], 0);
    return odds.find((o) => (roll -= o[1]) <= 0)?.[0] ?? 'raider';
  }

  /** A named ship burns in out of nowhere and stops across your path. It needs room, and waits until there is some. */
  challenge(): boolean {
    if (this.enemies.some((e) => e.capital) || this.gap < 9000 || (this.place?.kind === 'canyon')) return false;
    for (let i = 0; i < 24; i++) {
      this.randomDir(a).multiplyScalar(0.45).add(this.fwd).normalize();
      b.copy(this.player.pos).addScaledVector(a, this.rng.range(O.capital.stand[0], O.capital.stand[1]));
      if (this.gapTo(b) < 5000 || this.insideRock(b, 260)) continue;
      // Broadside to you, coming in along its own length.
      const from = c.crossVectors(a, this.up).normalize().multiplyScalar(this.rng.next() < 0.5 ? 1 : -1).clone();
      const e = spawnEnemy(this, 'capital', b);
      e.goal.copy(from); e.vel.copy(from); e.pos.addScaledVector(from, -ARRIVE.far);
      e.quat.setFromUnitVectors(a.set(0, 0, -1), from);
      for (const h of e.hull!) h.world.copy(h.at).applyQuaternion(e.quat).add(e.pos);
      this.nextCapital = this.time + O.capital.every + this.rng.range(-1, 1) * O.capital.spread;
      this.met++;
      return true;
    }
    return false;
  }

  /** Patch the hull. Returns how many sections it actually mended. */
  private mend(n: number) { const p = this.player, was = p.hull; p.hull = Math.min(T.player.hull, p.hull + n); return p.hull - was; }

  override killEnemy(e: Enemy, byPlayer: boolean, how: string) {
    const fresh = !e.dead;
    super.killEnemy(e, byPlayer, how);
    if (!fresh || !e.capital) return;
    this.player.shield = T.player.shield;
    this.emit({ t: 'capital', ship: e.capital, state: 'killed', mended: this.mend(O.capital.mend) });
  }

  protected override placeEnemy(type: EnemyType) {
    for (let i = 0; i < 40; i++) {
      this.randomDir(a).multiplyScalar(0.7).add(this.fwd).normalize();
      b.copy(this.player.pos).addScaledVector(a, this.rng.range(230, 340));
      if (this.gapTo(b) < 260 || this.insideRock(b, 26) || this.enemies.some((e) => e.pos.distanceTo(b) < 26)) continue;
      break;
    }
    spawnEnemy(this, type, b);
  }
}

/** As low as a ship can go over a world: the top of its air. */
export const floorOf = (w: Planet) => w.radius * (w.archetype === 'gasGiant' || w.archetype === 'iceGiant' ? 1.012 : 1.025);
