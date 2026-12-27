import { Quaternion, Vector3 } from 'three';
import { T } from '../tuning';
import { KIND, updateEnemies, spawnEnemy } from './enemies';
import { Rng } from './rng';
import { offerJumps, SECTORS, sectorRng, type SectorDef, type SectorKind } from './sectors';
import { updateTether } from './tether';
import { firePulse, updateMines, updateShots, updateWeapons } from './weapons';
import type { Asteroid, Body, Enemy, EnemyType, Gate, HurtCause, Input, Mine, Module, PayloadMod, Player, Shot, SimEvent, Tether, WeaponKind, WeaponSpec } from './types';

const DEG = Math.PI / 180;
const UP = new Vector3(0, 1, 0);
const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const q1 = new Quaternion();

/** Exponential approach that behaves the same at any step length. */
export const approach = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** What the same blow does to a light ship and to a heavy one. Great ships hardly notice. */
export const shove = (e: Enemy, light: number, heavy: number) => (KIND[e.type].light ? light : heavy * (e.hull ? 0.03 : 1));

/** Does the segment a->b pass within r of c? Returns the fraction along it, or -1. */
export function segHit(a: Vector3, b: Vector3, c: Vector3, r: number): number {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const fx = c.x - a.x, fy = c.y - a.y, fz = c.z - a.z;
  const len2 = dx * dx + dy * dy + dz * dz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, (fx * dx + fy * dy + fz * dz) / len2)) : 0;
  const ex = fx - dx * t, ey = fy - dy * t, ez = fz - dz * t;
  return ex * ex + ey * ey + ez * ez <= r * r ? t : -1;
}

export class World {
  readonly rng: Rng;
  time = 0;
  nextId = 1;
  events: SimEvent[] = [];

  player: Player;
  tether: Tether;
  enemies: Enemy[] = [];
  bodies: Body[] = [];
  shots: Shot[] = [];
  mines: Mine[] = [];
  asteroids: Asteroid[] = [];
  /** Hulls the slug now in flight has already struck. */
  readonly hullHits = new Set<number>();

  /** Sectors reached, counting the first. */
  sector = 0;
  kind: SectorKind = 'belt';
  gates: Gate[] = [];
  /** How far down the corridor (towards -Z) the front has come. The player starts each sector at 0. */
  front = 0;
  /** Jump drive, 0..1. The rings open when it's full. */
  drive = 0;
  /** Groups of ships met in this sector, and seconds until the next. */
  group = 0;
  rest = 0;
  score = 0;
  chain = 0;
  chainTimer = 0;
  kills = 0;
  rips = 0;

  /** Aim basis, refreshed each step from the player's yaw and pitch. */
  readonly fwd = new Vector3(0, 0, -1);
  /** Where the guns point. The same as the nose, unless the ship is heavy enough to trail behind the pilot's hand. */
  readonly aim = new Vector3(0, 0, -1);
  readonly right = new Vector3(1, 0, 0);
  readonly up = new Vector3(0, 1, 0);
  /** Point the crosshair ray starts from: just above the ship, so the ship never covers the target. */
  readonly eye = new Vector3();
  /** What the pulse cannon would shoot at right now. */
  assist: { enemy: Enemy; module: Module } | null = null;
  /** When true, the nose pulse cannon fires automatically whenever a target is under the crosshair. */
  autoFire = true;

  prev: Input = { dYaw: 0, dPitch: 0, forward: 0, strafe: 0, drift: false, dash: false, tether: false, fire: [false, false, false, false] };

  constructor(readonly seed = 1) {
    this.rng = new Rng(seed);
    this.player = {
      pos: new Vector3(), vel: new Vector3(0, 0, -T.flight.cruise), yaw: 0, pitch: 0,
      shield: T.player.shield, hull: T.player.hull, grace: 0,
      drifting: false, driftCharge: 0, dashTime: 0, dashCd: 0, dashDir: new Vector3(),
      pulseCd: 0, quiet: 0, slots: [null, null, null, null], burn: 0, dead: false,
    };
    this.tether = {
      mode: 'idle', t: 0, tip: new Vector3(), strain: 0, length: 0,
      enemy: null, module: null, body: null, anchor: new Vector3(),
    };
    this.enterSector('belt');
    this.updateAim();
  }

  get mult(): number {
    return Math.min(T.score.maxMult, 1 + Math.floor(this.chain / T.score.chainPerMult));
  }

  /** 0 on arrival in the first sector, 1 from about the ninth. Enemies get sharper with it; they never get more health. */
  get threat(): number { return Math.min(1, (this.sector - 1 + Math.max(0, this.group - 1) * 0.15) / 8); }

  /** Region cooling multiplier (overridden in OpenWorld by Cryo-Methane ice fields). */
  get regionCooling(): number { return 1; }
  /** Region passive shield recharge multiplier (overridden in OpenWorld by Ionized Plasma regions). */
  get regionShieldRegen(): number { return 1; }
  get def(): SectorDef { return SECTORS[this.kind]; }
  get frontSpeed(): number { return (T.front.speed + T.front.perSector * (this.sector - 1)) * this.def.front; }
  /** Distance from the front to a point; negative once it has passed. */
  gapTo(p: Vector3): number { return -p.z - this.front; }
  /** Which way leads straight away from the front, at a point. */
  away(_p: Vector3, out: Vector3): Vector3 { return out.set(0, 0, -1); }
  /** Closer than this to the front, the shield burns. */
  get burnRange(): number { return T.front.burnRange; }
  get gap(): number { return this.gapTo(this.player.pos); }
  /** 0 beyond the front's reach, 1 at its edge. */
  get heat(): number { return Math.min(1, Math.max(0, 1 - this.gap / T.front.riskFar)); }
  /** What flying this close is worth: 1 to 4 times score, and the same on the drive's own charging. */
  get risk(): number { const g = this.gap, f = T.front; return 1 + Number(g < f.riskFar) + Number(g < f.riskMid) + Number(g < f.riskNear); }
  /** Everything that multiplies a score right now: your chain, the front and the sector. */
  get total(): number { return this.mult * this.risk * this.def.score; }
  /** How far outside the corridor a point is, or a negative number inside it. */
  outside(p: Vector3): number { return Math.max(Math.hypot(p.x, p.y) - T.sector.radius, -p.z - T.sector.length - 160); }

  emit(e: SimEvent) { this.events.push(e); }

  randomDir(out: Vector3, rng = this.rng): Vector3 {
    const z = rng.range(-1, 1), a = rng.range(0, Math.PI * 2), r = Math.sqrt(1 - z * z);
    return out.set(r * Math.cos(a), z, r * Math.sin(a));
  }

  /** Lay out a sector and put the player at its near end. Whatever is on the tether comes along. */
  enterSector(kind: SectorKind) {
    const p = this.player, t = this.tether, moved = p.pos.clone().negate(), hull = p.hull;
    this.sector++;
    this.kind = kind;
    const def = this.def, rng = sectorRng(this.seed, this.sector), towed = t.mode === 'hold' ? t.body : null;
    this.enemies = []; this.shots = []; this.mines = []; this.asteroids = [];
    this.bodies = towed ? [towed] : [];
    if (towed) { towed.pos.add(moved); t.tip.add(moved); }
    else if (t.mode !== 'idle') { t.mode = 'idle'; t.enemy = t.module = t.body = null; t.strain = 0; }
    p.pos.set(0, 0, 0);
    this.front = -T.front.gap;
    this.drive = 0;
    this.group = 0;
    this.rest = this.sector === 1 ? 1.4 : 2.6;
    this.assist = null;
    if (this.sector > 1) {
      p.hull = Math.min(T.player.hull, p.hull + def.hull);
      p.grace = Math.max(p.grace, T.sector.arriveGrace);
      p.vel.setLength(Math.max(p.vel.length(), T.sector.arriveSpeed));
      this.giveShield(T.sector.shieldOnJump);
    }

    // The three rings sit across the far end, far enough apart to tell which one you're aiming at.
    this.gates = offerJumps(rng, this.sector, kind).map((to, i) => ({
      id: this.nextId++, to, pos: new Vector3((i - 1) * T.sector.gateSpread, rng.range(-45, 45), -T.sector.length + rng.range(-20, 20)),
    }));

    let tries = 0;
    const rocks = Math.round(T.sector.asteroids * def.rocks);
    while (this.asteroids.length < rocks && tries++ < 3000) {
      const radius = 7 + 30 * rng.next() ** 2.4;
      this.corridorPoint(v1, rng, -60, T.sector.length + 60);
      if (v1.length() < radius + 60 || this.gates.some((g) => g.pos.distanceTo(v1) < radius + 75)) continue;
      if (this.asteroids.some((a) => a.pos.distanceTo(v1) < a.radius + radius + 16)) continue;
      this.asteroids.push({
        pos: v1.clone(), radius, variant: rng.int(4),
        quat: new Quaternion().setFromAxisAngle(this.randomDir(v2, rng).clone(), rng.range(0, 6.28)),
      });
    }
    this.scatterWreckage(Math.round(T.sector.wreckage * def.wrecks), rng);
    for (let i = 0; i < def.guns; i++) {
      const kind = (['flak', 'flak', 'rail', 'mine'] as const)[rng.int(4)];
      for (let k = 0; k < 20; k++) {
        this.corridorPoint(v1, rng, 60, T.sector.length * 0.7);
        v1.multiply(v2.set(0.55, 0.7, 1));
        if (!this.insideRock(v1, 6)) break;
      }
      this.addBody(kind, v1, this.randomDir(v2, rng).multiplyScalar(2), 1.6, 1e9, kind, 0.6);
    }
    this.emit({ t: 'sector', n: this.sector, kind, mended: p.hull - hull, moved });
  }

  /** Somewhere in the corridor. Flattened, so the field reads as terrain with open sky above and below it. */
  protected corridorPoint(out: Vector3, rng: Rng, from: number, to: number): Vector3 {
    const a = rng.range(0, Math.PI * 2), r = T.sector.radius * 0.95 * Math.sqrt(rng.next());
    return out.set(Math.cos(a) * r, Math.sin(a) * r * 0.5, -rng.range(from, to));
  }

  private scatterWreckage(count: number, rng: Rng) {
    for (let i = 0; i < count; i++) {
      this.corridorPoint(v1, rng, 0, T.sector.length);
      if (this.insideRock(v1, 4) || v1.distanceTo(this.player.pos) < 20) continue;
      this.addBody('chunk', v1, this.randomDir(v2, rng).multiplyScalar(rng.range(0, 3)), rng.range(1, 2.4), 1e9);
    }
  }

  insideRock(p: Vector3, pad: number): boolean {
    return this.asteroids.some((a) => a.pos.distanceToSquared(p) < (a.radius + pad) ** 2);
  }

  /** Is there an asteroid between two points? */
  blocked(a: Vector3, b: Vector3): boolean {
    return this.asteroids.some((r) => segHit(a, b, r.pos, r.radius) >= 0);
  }

  addBody(shape: Body['shape'], pos: Vector3, vel: Vector3, radius: number, life: number, weapon: WeaponKind | null = null, charge = 1, spec?: WeaponSpec): Body {
    // Keep the pool bounded: retire the oldest plain wreckage first.
    if (this.bodies.length > 170) {
      const old = this.bodies.find((b) => b.shape === 'chunk' && !b.held && b.thrown <= 0);
      if (old) old.dead = true;
    }
    const body: Body = {
      id: this.nextId++, shape, pos: pos.clone(), vel: vel.clone(), quat: new Quaternion().setFromAxisAngle(this.randomDir(v3).clone(), this.rng.range(0, 6)),
      spin: this.randomDir(v3).clone().multiplyScalar(this.rng.range(0.3, 2.5)),
      radius, life, weapon, spec, charge, held: false, thrown: 0, bomb: false, target: null, dead: false,
    };
    this.bodies.push(body);
    return body;
  }

  updateAim() {
    const p = this.player, cp = Math.cos(p.pitch);
    this.fwd.set(-Math.sin(p.yaw) * cp, Math.sin(p.pitch), -Math.cos(p.yaw) * cp);
    this.right.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
    this.up.crossVectors(this.right, this.fwd);
    this.aim.copy(this.fwd);
    this.eye.copy(p.pos).addScaledVector(this.up, 3.4);
  }

  /** Best module near the crosshair. Lower score wins; uncracked guns are preferred because they're what you want. */
  pickModule(coneDeg: number, range: number): { enemy: Enemy; module: Module } | null {
    let best: { enemy: Enemy; module: Module } | null = null, bestScore = Infinity;
    for (const e of this.enemies) {
      if (e.dead) continue;
      for (const m of e.modules) {
        v1.subVectors(m.world, this.eye);
        const d = v1.length();
        if (d > range || d < 1) continue;
        // Turrets on the far side of a great hull can't be seen, let alone hit.
        if (m.out && v2.copy(m.out).applyQuaternion(e.quat).dot(v1) > d * 0.25) continue;
        const ang = Math.acos(Math.min(1, v1.dot(this.aim) / d));
        const size = Math.atan(m.radius / d);
        const off = Math.max(0, ang - size);
        if (off > coneDeg * DEG) continue;
        let score = off + d * 0.00005;
        if (m.cracked) score += 0.05;
        else if (m.kind !== 'core' && m.kind !== 'plate') score -= 0.02;
        if (score < bestScore) { bestScore = score; best = { enemy: e, module: m }; }
      }
    }
    if (best && this.blocked(this.player.pos, best.module.world)) return null;
    return best;
  }

  /** Where the crosshair ray first meets something, or a far point. Used to converge guns on it. */
  aimPoint(out: Vector3, range = 300): Vector3 {
    let t = 1;
    v1.copy(this.eye).addScaledVector(this.aim, range);
    for (const e of this.enemies) {
      for (const o of e.hull ?? [{ world: e.pos, r: e.radius }]) { const h = segHit(this.eye, v1, o.world, o.r); if (h >= 0 && h < t) t = h; }
    }
    for (const a of this.asteroids) {
      const h = segHit(this.eye, v1, a.pos, a.radius);
      if (h >= 0 && h < t) t = h;
    }
    return out.copy(this.eye).addScaledVector(this.aim, Math.max(25, range * t));
  }

  addScore(base: number): number {
    this.chain++;
    this.chainTimer = T.score.chainTime;
    const got = Math.round(base * this.total);
    this.score += got;
    return got;
  }

  charge(n: number) {
    if (this.drive >= 1) return;
    // Later sectors bring more ships, so each one counts for less.
    this.drive = Math.min(1, this.drive + (n * this.def.drive) / (1 + 0.09 * (this.sector - 1)));
    if (this.drive >= 1) this.emit({ t: 'driveReady' });
  }

  giveShield(n: number) {
    this.player.shield = Math.min(T.player.shield, this.player.shield + n);
  }

  hurtPlayer(amount: number, from: Vector3, cause: HurtCause) {
    const p = this.player;
    if (p.dead || p.grace > 0 || p.dashTime > 0) return;
    if (p.shield > 0) {
      p.shield = Math.max(0, p.shield - amount);
      // A hit that empties the shield never spills into the hull: you always get a moment to react.
      if (p.shield === 0) p.grace = 0.35;
      this.emit({ t: 'hurt', from: from.clone(), amount, hull: false, cause });
      return;
    }
    p.hull--;
    p.grace = T.player.hullGrace;
    this.emit({ t: 'hurt', from: from.clone(), amount, hull: true, cause });
    if (p.hull <= 0) {
      p.dead = true;
      if (this.tether.body) this.tether.body.held = false;
      this.tether.mode = 'idle';
      this.emit({ t: 'dead' });
    }
  }

  /** Damage one module. Armour cracks first; once cracked, hits bleed into the core instead. */
  hitModule(e: Enemy, m: Module, damage: number, byPlayer: boolean, how: string, payload?: PayloadMod) {
    if (e.dead) return;
    m.flash = 1;
    if (payload === 'incendiary') e.burn = Math.max(e.burn ?? 0, 3.6);
    if (payload === 'cryo') e.chill = Math.max(e.chill ?? 0, 3.2);
    if (payload === 'emp') {
      e.emp = Math.max(e.emp ?? 0, 2.2);
      if (e.guard || m.kind === 'emitter' || e.type === 'warden') damage *= 1.75;
    }
    if (payload === 'ap' && !m.cracked && m.kind !== 'core') damage *= 1.75;
    if (e.guard) damage *= payload === 'emp' ? 0.72 : GUARDED;
    // A great ship's reactor sits behind armour doors. Break those first.
    if (m.kind === 'core' && e.hull && e.modules.some((x) => x.kind === 'plate' && !x.cracked)) damage *= payload === 'ap' ? 0.42 : 0.2;
    if (m.kind === 'core') e.core -= damage;
    else if (m.cracked) e.core -= damage * 0.5;
    else {
      m.armor -= damage;
      if (m.armor <= 0) {
        m.cracked = true;
        this.emit({ t: 'crack', pos: m.world.clone(), kind: m.kind });
      }
    }
    if (e.core <= 0) this.killEnemy(e, byPlayer, how);
  }

  /** Damage everything in a sphere, including the player when it's not their own blast. */
  blast(pos: Vector3, radius: number, damage: number, byPlayer: boolean, kind: 'mine' | 'bomb' | 'mortar', payload?: PayloadMod) {
    this.emit({ t: 'blast', pos: pos.clone(), radius, kind });
    for (const e of [...this.enemies]) {
      if (e.dead || e.pos.distanceTo(pos) > radius + e.reach) continue;
      for (const m of [...e.modules]) {
        const d = Math.max(0, m.world.distanceTo(pos) - m.radius);
        if (d < radius) this.hitModule(e, m, damage * (1 - 0.6 * (d / radius)), byPlayer, kind, payload);
      }
      e.vel.addScaledVector(v1.subVectors(e.pos, pos).normalize(), shove(e, 45, 10) * (payload === 'concussive' ? 2.1 : 1));
    }
    for (const b of this.bodies) {
      if (b.dead || b.held) continue;
      const d = b.pos.distanceTo(pos);
      if (d < radius * 1.4) b.vel.addScaledVector(v1.subVectors(b.pos, pos).normalize(), 40 * (1 - d / (radius * 1.4)));
    }
    if (!byPlayer) {
      const d = this.player.pos.distanceTo(pos);
      if (d < radius) this.hurtPlayer((kind === 'mortar' ? 26 : 40) * (1 - 0.6 * (d / radius)), pos, 'mine');
    }
  }

  killEnemy(e: Enemy, byPlayer: boolean, how: string) {
    if (e.dead) return;
    e.dead = true;
    this.kills++;
    const kind = KIND[e.type];
    this.charge(kind.light ? T.drive.raider : T.drive.hulk);
    const base = kind.score;
    const score = this.addScore(byPlayer ? (how === 'throw' || how === 'bomb' ? base * 2 : base) : base * 1.5);
    this.giveShield(T.player.shieldOnKill);
    this.emit({ t: 'kill', pos: e.pos.clone(), vel: e.vel.clone(), enemy: e.type, id: e.id, score, how: byPlayer ? how : 'friendly fire' });
    // Whatever it was carrying is left floating, but damaged: tearing parts off a live ship pays better.
    for (const m of e.modules) {
      if (m.kind === 'core') continue;
      v1.subVectors(m.world, e.pos).normalize().multiplyScalar(this.rng.range(8, 18)).add(e.vel);
      if (m.kind === 'plate' || m.kind === 'emitter') this.addBody('plate', m.world, v1, 2.2, 40);
      else this.addBody(m.kind, m.world, v1, 1.6, 14, m.kind, 0.5, m.spec);
    }
    const chunks = kind.light ? 3 : e.hull ? 26 : 9;
    for (let i = 0; i < chunks; i++) {
      this.randomDir(v1);
      v2.copy(e.hull ? e.hull[i % e.hull.length].world : e.pos).addScaledVector(v1, e.radius * 0.5);
      v1.multiplyScalar(this.rng.range(10, 30)).addScaledVector(e.vel, 0.6);
      this.addBody('chunk', v2, v1, this.rng.range(0.7, kind.light ? 1.3 : e.hull ? 4 : 2.4), this.rng.range(25, 45));
    }
  }

  /** Ships have to push their own weight round: limited turning force, limited thrust, less of it sideways. */
  get heavy(): boolean { return false; }
  protected steer(input: Input, _dt: number) {
    const p = this.player;
    p.yaw += input.dYaw;
    p.pitch = Math.max(-1.35, Math.min(1.35, p.pitch + input.dPitch));
  }

  /** Fill in what a hand would do to bring the aim onto a direction. `miss` is how far off it is, sideways and up. */
  steerTo(out: Input, dir: Vector3, missX: number, missY: number, most: number, gain: number) {
    const yaw = Math.atan2(-dir.x, -dir.z) + missX, pitch = Math.asin(Math.max(-1, Math.min(1, dir.y))) + missY;
    const wrap = Math.atan2(Math.sin(yaw - this.player.yaw), Math.cos(yaw - this.player.yaw));
    out.dYaw = Math.max(-most, Math.min(most, wrap * gain));
    out.dPitch = Math.max(-most, Math.min(most, (pitch - this.player.pitch) * gain));
  }

  step(input: Input, dt: number) {
    this.time += dt;
    const p = this.player;
    this.steer(input, dt);
    this.updateAim();
    const was = p.pos.clone();
    if (!p.dead) {
      this.updateFlight(input, dt);
      this.updateAim();
      this.assist = this.pickModule(T.aim.assistDeg, T.aim.range);
      updateTether(this, input, dt);
      updateWeapons(this, input, dt);
      firePulse(this, input, dt);
    } else {
      p.vel.multiplyScalar(1 - approach(0.6, dt));
      p.pos.addScaledVector(p.vel, dt);
      this.assist = null;
    }
    updateEnemies(this, dt);
    updateMines(this, dt);
    updateShots(this, dt);
    this.updateBodies(dt);
    if (this.chainTimer > 0 && (this.chainTimer -= dt) <= 0) this.chain = 0;
    this.updateFront(dt);
    this.updateGroups(dt);
    this.enemies = this.enemies.filter((e) => !e.dead);
    this.bodies = this.bodies.filter((b) => !b.dead);
    this.mines = this.mines.filter((m) => !m.dead);
    this.prev = { ...input, fire: [...input.fire] };
    this.checkGates(was);
  }

  protected updateFlight(input: Input, dt: number) {
    const p = this.player, f = T.flight, swinging = this.tether.mode === 'swing';
    p.grace = Math.max(0, p.grace - dt);
    p.dashCd = Math.max(0, p.dashCd - dt);

    if (input.dash && !this.prev.dash && p.dashCd <= 0) {
      p.dashDir.set(0, 0, 0).addScaledVector(this.fwd, input.forward).addScaledVector(this.right, input.strafe);
      if (p.dashDir.lengthSq() < 0.01) p.dashDir.copy(this.fwd);
      p.dashDir.normalize();
      p.dashTime = f.dashTime;
      p.dashCd = f.dashCooldown;
      this.emit({ t: 'dash', pos: p.pos.clone(), dir: p.dashDir.clone() });
    }

    if (input.drift && !p.drifting) this.emit({ t: 'driftStart' });
    if (!input.drift && p.drifting) {
      // Leaving a drift snaps your momentum onto the crosshair and pays out the charge as speed.
      const speed = p.vel.length() + f.kickSpeed * p.driftCharge;
      p.vel.lerp(v1.copy(this.fwd).multiplyScalar(speed), 0.3 + 0.6 * p.driftCharge);
      if (p.driftCharge > 0.3) this.emit({ t: 'driftKick', power: p.driftCharge });
      p.driftCharge = 0;
    }
    p.drifting = input.drift;

    if (p.dashTime > 0) {
      p.dashTime -= dt;
      p.vel.copy(p.dashDir).multiplyScalar(f.dashSpeed);
      if (p.dashTime <= 0) p.vel.multiplyScalar(0.62);
    } else if (p.drifting || swinging) {
      if (p.drifting) p.driftCharge = Math.min(1, p.driftCharge + dt / f.kickChargeTime);
      p.vel.addScaledVector(this.fwd, input.forward * f.driftThrust * dt);
      p.vel.addScaledVector(this.right, input.strafe * f.driftThrust * dt);
      p.vel.multiplyScalar(1 - approach(f.driftDrag, dt));
    } else {
      const fw = input.forward > 0 ? f.forward : input.forward < 0 ? -f.reverse : f.cruise;
      v1.copy(this.fwd).multiplyScalar(fw).addScaledVector(this.right, input.strafe * f.strafe);
      const speed = p.vel.length(), want = v1.length();
      if (speed > want + 1 && input.forward >= 0 && want > 0) {
        // Keep extra speed from dashes, kicks and swings for a while instead of throwing it away.
        const keep = want + (speed - want) * (1 - approach(f.overspeedDecay, dt));
        v1.multiplyScalar(keep / want);
      }
      p.vel.lerp(v1, approach(f.grip, dt));
    }

    p.pos.addScaledVector(p.vel, dt);

    // Soft edge: the further out you go, the harder you're pushed back.
    const out = this.outside(p.pos), side = Math.hypot(p.pos.x, p.pos.y);
    if (out > 0) {
      if (side > T.sector.radius) v1.set(p.pos.x / side, p.pos.y / side, 0); else v1.set(0, 0, -1);
      // Gentle at first, then firm enough to turn round even a dash.
      p.vel.addScaledVector(v1, -(Math.min(220, out * 3) + Math.max(0, out - 80) * 8) * dt);
    }

    this.bumpRocks();
  }

  /** How far a rock's surface is from its centre, in the direction of a point. */
  protected surface(a: Asteroid, _p: Vector3): number { return a.radius; }

  protected bumpRocks() {
    const p = this.player;
    for (const a of this.asteroids) {
      v1.subVectors(p.pos, a.pos);
      const d = v1.length();
      if (d >= a.radius * 1.3 + T.player.radius) continue;
      const min = this.surface(a, p.pos) + T.player.radius;
      if (d >= min) continue;
      v1.divideScalar(d || 1);
      p.pos.copy(a.pos).addScaledVector(v1, min);
      const into = -p.vel.dot(v1);
      if (into > 0) {
        p.vel.addScaledVector(v1, into * 1.5);
        this.emit({ t: 'spark', pos: v2.copy(p.pos).addScaledVector(v1, -T.player.radius).clone(), dir: v1.clone(), kind: 'rock' });
        if (into > 38) this.hurtPlayer(into * 0.28, a.pos, 'rock');
      }
    }
  }

  private updateBodies(dt: number) {
    const p = this.player;
    for (const b of this.bodies) {
      if (b.dead) continue;
      b.life -= b.held ? 0 : dt;
      if (b.life <= 0) { b.dead = true; continue; }
      b.quat.premultiply(q1.setFromAxisAngle(v1.copy(b.spin).normalize(), b.spin.length() * dt));

      if (b.thrown > 0) {
        b.thrown -= dt;
        if (b.target) {
          // Thrown things curve gently towards what you were aiming at.
          const speed = b.vel.length();
          v1.subVectors(b.target.world, b.pos).normalize();
          b.vel.addScaledVector(v1, speed * 3.2 * dt).setLength(speed);
        }
      } else if (!b.held) b.vel.multiplyScalar(1 - approach(0.25, dt));

      v2.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);

      for (const a of this.asteroids) {
        const h = segHit(v2, b.pos, a.pos, a.radius + b.radius * 0.6);
        if (h < 0) continue;
        if (b.thrown > 0) { this.shatter(b); break; }
        v1.subVectors(b.pos, a.pos).normalize();
        b.pos.copy(a.pos).addScaledVector(v1, a.radius + b.radius * 0.6);
        const into = -b.vel.dot(v1);
        if (into > 0) b.vel.addScaledVector(v1, into * 1.4);
      }
      if (b.dead) continue;

      const dangerous = b.thrown > 0 || (b.held && b.vel.length() > 55);
      for (const e of this.enemies) {
        if (e.dead || (e.hull ? !e.hull.some((o) => segHit(v2, b.pos, o.world, o.r + b.radius + 1.5) >= 0) && !e.modules.some((m) => segHit(v2, b.pos, m.world, m.radius + b.radius) >= 0) : segHit(v2, b.pos, e.pos, e.radius + b.radius + 1.5) < 0)) continue;
        if (!dangerous) {
          v1.subVectors(b.pos, e.pos).normalize();
          b.vel.addScaledVector(v1, 20 * dt * 10);
          continue;
        }
        // Credit the hit to whichever part it landed nearest.
        const m = e.modules.reduce((x, y) => (x.world.distanceToSquared(b.pos) - x.radius < y.world.distanceToSquared(b.pos) - y.radius ? x : y));
        if (!b.bomb) this.hitModule(e, m, T.thrown.damage * (0.7 + b.radius * 0.4), true, 'throw');
        if (!e.dead) e.vel.addScaledVector(b.vel, shove(e, 0.5, 0.08));
        if (b.held) { this.tether.mode = 'idle'; this.tether.body = null; b.held = false; }
        this.shatter(b);
        break;
      }
      if (b.dead || b.held || b.thrown > 0) continue;

      // Loose wreckage nudges out of the player's way rather than punishing them for flying through a fight.
      const d = b.pos.distanceTo(p.pos);
      if (d < b.radius + T.player.radius + 0.6 && this.tether.body !== b) {
        b.vel.addScaledVector(v1.subVectors(b.pos, p.pos).normalize(), 30).addScaledVector(p.vel, 0.4);
        this.emit({ t: 'spark', pos: b.pos.clone(), dir: v1.clone(), kind: 'rock' });
      }
    }
  }

  private shatter(b: Body) {
    b.dead = true;
    if (b.bomb) this.blast(b.pos, T.thrown.bombRadius, T.thrown.bombDamage, true, 'bomb');
    else this.emit({ t: 'impact', pos: b.pos.clone(), radius: b.radius });
  }

  /** The front takes everything it reaches: rocks, wreckage, ships and, given a few seconds, you. */
  protected updateFront(dt: number) {
    this.front += this.frontSpeed * dt;
    this.frontContact(dt);
  }

  protected frontContact(dt: number) {
    this.asteroids = this.asteroids.filter((a) => this.gapTo(a.pos) > -a.radius);
    for (const b of this.bodies) if (this.gapTo(b.pos) < 0) b.dead = true;
    for (const m of this.mines) if (this.gapTo(m.pos) < 0) m.dead = true;
    for (const s of this.shots) if (this.gapTo(s.pos) < 0) s.life = 0;

    const p = this.player, f = T.front, gap = this.gap;
    if (p.dead) return;
    this.charge(T.drive.perSecond * this.risk * dt);
    if (gap > this.burnRange) { p.burn = 0; return; }
    if ((p.burn -= dt) > 0) return;
    p.burn = f.burnEvery;
    this.hurtPlayer(gap < 0 ? f.insideDamage : f.burnDamage, v1.copy(p.pos).addScaledVector(this.away(p.pos, v2), -40), 'front');
  }

  protected checkGates(was: Vector3) {
    if (this.drive < 1 || this.player.dead) return;
    const gate = this.gates.find((g) => segHit(was, this.player.pos, g.pos, T.sector.gateRadius) >= 0);
    if (!gate) return;
    const risk = this.risk;
    this.emit({ t: 'jump', to: gate.to, risk, score: this.addScore(T.score.jump * this.sector) });
    this.enterSector(gate.to);
  }

  /** Ships keep coming for as long as you stay: sooner once a group is beaten, and each group bigger than the last. */
  protected updateGroups(dt: number) {
    if (this.player.dead) return;
    const g = T.groups, alive = this.enemies.reduce((n, e) => n + Number(!e.dead), 0);
    if (!alive) this.rest = Math.min(this.rest, g.lull);
    if ((this.rest -= dt) > 0) return;
    if (alive > g.maxAlive * 0.5) { this.rest = 4; return; }
    this.group++;
    this.rest = g.every;
    this.emit({ t: 'group', n: this.group });

    // Threat budget: raiders cost 1, Hulks cost 4. Groups alternate between swarms and heavies.
    let budget = (g.first + g.perSector * (this.sector - 1) + g.perGroup * (this.group - 1)) * this.def.ships, n = alive;
    const { hulks } = this.def, heavy = this.group % 2 === 0;
    while (budget >= 1 && n < g.maxAlive) {
      const hulk = budget >= 3.4 && this.rng.next() < (heavy ? Math.min(1, hulks * 1.6) : hulks === 1 ? 1 : hulks * 0.4);
      this.placeEnemy(hulk ? 'hulk' : 'raider');
      budget -= hulk ? 4 : 1;
      n++;
    }
  }

  protected placeEnemy(type: EnemyType) {
    // Arrive ahead of the player, spread out, never inside a rock, on top of them or behind the front.
    for (let i = 0; i < 30; i++) {
      this.randomDir(v1).multiplyScalar(0.75).add(this.fwd).normalize();
      v1.y *= 0.5;
      v2.copy(this.player.pos).addScaledVector(v1.normalize(), this.rng.range(170, 260));
      const side = Math.hypot(v2.x, v2.y);
      if (side > T.sector.radius) { v2.x *= T.sector.radius / side; v2.y *= T.sector.radius / side; }
      v2.z = -Math.min(T.sector.length + 60, Math.max(this.front + 170, -v2.z));
      if (this.insideRock(v2, 14) || v2.distanceTo(this.player.pos) < 90) continue;
      if (this.enemies.some((e) => e.pos.distanceTo(v2) < 24)) continue;
      break;
    }
    spawnEnemy(this, type, v2);
  }
}

/** What's left of a hit on a ship under a warden's cover. */
const GUARDED = 0.3;

export { UP };
