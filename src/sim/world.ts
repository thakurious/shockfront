import { Quaternion, Vector3 } from 'three';
import { T } from '../tuning';
import { updateEnemies, spawnEnemy } from './enemies';
import { Rng } from './rng';
import { updateTether } from './tether';
import { firePulse, updateMines, updateShots, updateWeapons } from './weapons';
import type { Asteroid, Body, Enemy, Input, Mine, Module, Player, Shot, SimEvent, Tether, WeaponKind } from './types';

const DEG = Math.PI / 180;
const UP = new Vector3(0, 1, 0);
const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const q1 = new Quaternion();

/** Exponential approach that behaves the same at any step length. */
export const approach = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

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

  wave = 0;
  rest = 1.4;
  score = 0;
  chain = 0;
  chainTimer = 0;
  kills = 0;
  rips = 0;

  /** Aim basis, refreshed each step from the player's yaw and pitch. */
  readonly fwd = new Vector3(0, 0, -1);
  readonly right = new Vector3(1, 0, 0);
  readonly up = new Vector3(0, 1, 0);
  /** Point the crosshair ray starts from: just above the ship, so the ship never covers the target. */
  readonly eye = new Vector3();
  /** What the pulse cannon would shoot at right now. */
  assist: { enemy: Enemy; module: Module } | null = null;

  prev: Input = { dYaw: 0, dPitch: 0, forward: 0, strafe: 0, drift: false, dash: false, tether: false, fire: [false, false] };

  constructor(readonly seed = 1) {
    this.rng = new Rng(seed);
    this.player = {
      pos: new Vector3(), vel: new Vector3(0, 0, -T.flight.cruise), yaw: 0, pitch: 0,
      shield: T.player.shield, hull: T.player.hull, grace: 0,
      drifting: false, driftCharge: 0, dashTime: 0, dashCd: 0, dashDir: new Vector3(),
      pulseCd: 0, quiet: 0, slots: [null, null], dead: false,
    };
    this.tether = {
      mode: 'idle', t: 0, tip: new Vector3(), strain: 0, length: 0,
      enemy: null, module: null, body: null, anchor: new Vector3(),
    };
    this.buildArena();
    this.updateAim();
  }

  get mult(): number {
    return Math.min(T.score.maxMult, 1 + Math.floor(this.chain / T.score.chainPerMult));
  }

  /** 0 on the first wave, 1 from wave 11 on. Enemies get sharper with it; they never get more health. */
  get threat(): number { return Math.min(1, Math.max(0, this.wave - 1) / 10); }

  emit(e: SimEvent) { this.events.push(e); }

  randomDir(out: Vector3): Vector3 {
    const z = this.rng.range(-1, 1), a = this.rng.range(0, Math.PI * 2), r = Math.sqrt(1 - z * z);
    return out.set(r * Math.cos(a), z, r * Math.sin(a));
  }

  private buildArena() {
    const { rng } = this;
    let tries = 0;
    while (this.asteroids.length < T.arena.asteroids && tries++ < 2000) {
      const radius = 7 + 30 * rng.next() ** 2.4;
      // A flattened field reads as terrain and leaves open sky above and below it.
      this.randomDir(v1).multiplyScalar(T.arena.radius * Math.cbrt(rng.range(0.004, 1)));
      v1.y *= 0.5;
      if (v1.length() < radius + 45) continue;
      if (this.asteroids.some((a) => a.pos.distanceTo(v1) < a.radius + radius + 16)) continue;
      this.asteroids.push({
        pos: v1.clone(), radius, variant: rng.int(4),
        quat: new Quaternion().setFromAxisAngle(this.randomDir(v2).clone(), rng.range(0, 6.28)),
      });
    }
    this.scatterWreckage(T.arena.wreckage);
  }

  private scatterWreckage(count: number) {
    for (let i = 0; i < count; i++) {
      this.randomDir(v1).multiplyScalar(T.arena.radius * 0.8 * Math.cbrt(this.rng.range(0.01, 1)));
      v1.y *= 0.5;
      if (this.insideRock(v1, 4) || v1.distanceTo(this.player.pos) < 20) continue;
      this.addBody('chunk', v1, this.randomDir(v2).multiplyScalar(this.rng.range(0, 3)), this.rng.range(1, 2.4), 1e9);
    }
  }

  insideRock(p: Vector3, pad: number): boolean {
    return this.asteroids.some((a) => a.pos.distanceToSquared(p) < (a.radius + pad) ** 2);
  }

  /** Is there an asteroid between two points? */
  blocked(a: Vector3, b: Vector3): boolean {
    return this.asteroids.some((r) => segHit(a, b, r.pos, r.radius) >= 0);
  }

  addBody(shape: Body['shape'], pos: Vector3, vel: Vector3, radius: number, life: number, weapon: WeaponKind | null = null, charge = 1): Body {
    // Keep the pool bounded: retire the oldest plain wreckage first.
    if (this.bodies.length > 170) {
      const old = this.bodies.find((b) => b.shape === 'chunk' && !b.held && b.thrown <= 0);
      if (old) old.dead = true;
    }
    const body: Body = {
      id: this.nextId++, shape, pos: pos.clone(), vel: vel.clone(), quat: new Quaternion().setFromAxisAngle(this.randomDir(v3).clone(), this.rng.range(0, 6)),
      spin: this.randomDir(v3).clone().multiplyScalar(this.rng.range(0.3, 2.5)),
      radius, life, weapon, charge, held: false, thrown: 0, bomb: false, target: null, dead: false,
    };
    this.bodies.push(body);
    return body;
  }

  updateAim() {
    const p = this.player, cp = Math.cos(p.pitch);
    this.fwd.set(-Math.sin(p.yaw) * cp, Math.sin(p.pitch), -Math.cos(p.yaw) * cp);
    this.right.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
    this.up.crossVectors(this.right, this.fwd);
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
        const ang = Math.acos(Math.min(1, v1.dot(this.fwd) / d));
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
    v1.copy(this.eye).addScaledVector(this.fwd, range);
    for (const e of this.enemies) {
      const h = segHit(this.eye, v1, e.pos, e.radius);
      if (h >= 0 && h < t) t = h;
    }
    for (const a of this.asteroids) {
      const h = segHit(this.eye, v1, a.pos, a.radius);
      if (h >= 0 && h < t) t = h;
    }
    return out.copy(this.eye).addScaledVector(this.fwd, Math.max(25, range * t));
  }

  addScore(base: number): number {
    this.chain++;
    this.chainTimer = T.score.chainTime;
    const got = base * this.mult;
    this.score += got;
    return got;
  }

  giveShield(n: number) {
    this.player.shield = Math.min(T.player.shield, this.player.shield + n);
  }

  hurtPlayer(amount: number, from: Vector3) {
    const p = this.player;
    if (p.dead || p.grace > 0 || p.dashTime > 0) return;
    if (p.shield > 0) {
      p.shield = Math.max(0, p.shield - amount);
      // A hit that empties the shield never spills into the hull: you always get a moment to react.
      if (p.shield === 0) p.grace = 0.35;
      this.emit({ t: 'hurt', from: from.clone(), amount, hull: false });
      return;
    }
    p.hull--;
    p.grace = T.player.hullGrace;
    this.emit({ t: 'hurt', from: from.clone(), amount, hull: true });
    if (p.hull <= 0) {
      p.dead = true;
      if (this.tether.body) this.tether.body.held = false;
      this.tether.mode = 'idle';
      this.emit({ t: 'dead' });
    }
  }

  /** Damage one module. Armour cracks first; once cracked, hits bleed into the core instead. */
  hitModule(e: Enemy, m: Module, damage: number, byPlayer: boolean, how: string) {
    if (e.dead) return;
    m.flash = 1;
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
  blast(pos: Vector3, radius: number, damage: number, byPlayer: boolean, kind: 'mine' | 'bomb') {
    this.emit({ t: 'blast', pos: pos.clone(), radius, kind });
    for (const e of [...this.enemies]) {
      if (e.dead || e.pos.distanceTo(pos) > radius + e.radius) continue;
      for (const m of [...e.modules]) {
        const d = Math.max(0, m.world.distanceTo(pos) - m.radius);
        if (d < radius) this.hitModule(e, m, damage * (1 - 0.6 * (d / radius)), byPlayer, kind);
      }
      e.vel.addScaledVector(v1.subVectors(e.pos, pos).normalize(), e.type === 'raider' ? 45 : 10);
    }
    for (const b of this.bodies) {
      if (b.dead || b.held) continue;
      const d = b.pos.distanceTo(pos);
      if (d < radius * 1.4) b.vel.addScaledVector(v1.subVectors(b.pos, pos).normalize(), 40 * (1 - d / (radius * 1.4)));
    }
    if (!byPlayer) {
      const d = this.player.pos.distanceTo(pos);
      if (d < radius) this.hurtPlayer(40 * (1 - 0.6 * (d / radius)), pos);
    }
  }

  killEnemy(e: Enemy, byPlayer: boolean, how: string) {
    if (e.dead) return;
    e.dead = true;
    this.kills++;
    const base = e.type === 'raider' ? T.score.raider : T.score.hulk;
    const score = this.addScore(byPlayer ? (how === 'throw' || how === 'bomb' ? base * 2 : base) : base * 1.5);
    this.giveShield(T.player.shieldOnKill);
    this.emit({ t: 'kill', pos: e.pos.clone(), vel: e.vel.clone(), enemy: e.type, score, how: byPlayer ? how : 'friendly fire' });
    // Whatever it was carrying is left floating, but damaged: tearing parts off a live ship pays better.
    for (const m of e.modules) {
      if (m.kind === 'core') continue;
      v1.subVectors(m.world, e.pos).normalize().multiplyScalar(this.rng.range(8, 18)).add(e.vel);
      if (m.kind === 'plate') this.addBody('plate', m.world, v1, 2.2, 40);
      else this.addBody(m.kind, m.world, v1, 1.6, 14, m.kind, 0.5);
    }
    const chunks = e.type === 'raider' ? 3 : 9;
    for (let i = 0; i < chunks; i++) {
      this.randomDir(v1);
      v2.copy(e.pos).addScaledVector(v1, e.radius * 0.5);
      v1.multiplyScalar(this.rng.range(10, 30)).addScaledVector(e.vel, 0.6);
      this.addBody('chunk', v2, v1, this.rng.range(0.7, e.type === 'raider' ? 1.3 : 2.4), this.rng.range(25, 45));
    }
  }

  step(input: Input, dt: number) {
    this.time += dt;
    const p = this.player;
    p.yaw += input.dYaw;
    p.pitch = Math.max(-1.35, Math.min(1.35, p.pitch + input.dPitch));
    this.updateAim();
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
    this.updateWaves(dt);
    this.enemies = this.enemies.filter((e) => !e.dead);
    this.bodies = this.bodies.filter((b) => !b.dead);
    this.mines = this.mines.filter((m) => !m.dead);
    this.prev = { ...input, fire: [...input.fire] };
  }

  private updateFlight(input: Input, dt: number) {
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
    const out = p.pos.length() - T.arena.radius;
    if (out > 0) p.vel.addScaledVector(v1.copy(p.pos).normalize(), -Math.min(220, out * 3) * dt);

    for (const a of this.asteroids) {
      v1.subVectors(p.pos, a.pos);
      const d = v1.length(), min = a.radius + T.player.radius;
      if (d >= min) continue;
      v1.divideScalar(d || 1);
      p.pos.copy(a.pos).addScaledVector(v1, min);
      const into = -p.vel.dot(v1);
      if (into > 0) {
        p.vel.addScaledVector(v1, into * 1.5);
        this.emit({ t: 'spark', pos: v2.copy(p.pos).addScaledVector(v1, -T.player.radius).clone(), dir: v1.clone(), kind: 'rock' });
        if (into > 38) this.hurtPlayer(into * 0.28, a.pos);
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
        if (e.dead || segHit(v2, b.pos, e.pos, e.radius + b.radius + 1.5) < 0) continue;
        if (!dangerous) {
          v1.subVectors(b.pos, e.pos).normalize();
          b.vel.addScaledVector(v1, 20 * dt * 10);
          continue;
        }
        // Credit the hit to whichever part it landed nearest.
        const m = e.modules.reduce((x, y) => (x.world.distanceToSquared(b.pos) - x.radius < y.world.distanceToSquared(b.pos) - y.radius ? x : y));
        if (!b.bomb) this.hitModule(e, m, T.thrown.damage * (0.7 + b.radius * 0.4), true, 'throw');
        if (!e.dead) e.vel.addScaledVector(b.vel, e.type === 'raider' ? 0.5 : 0.08);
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

  private updateWaves(dt: number) {
    if (this.player.dead || this.enemies.some((e) => !e.dead)) return;
    if (this.rest > 100) {
      this.emit({ t: 'waveClear', n: this.wave });
      this.rest = T.waves.rest;
    }
    if ((this.rest -= dt) > 0) return;
    this.wave++;
    this.rest = 1000; // re-armed when the wave is cleared
    this.emit({ t: 'wave', n: this.wave });
    if (this.bodies.length < T.arena.wreckage * 0.7) this.scatterWreckage(20);

    // Threat budget: raiders cost 1, hulks cost 4. Waves alternate between swarms and heavies.
    let budget = T.waves.first + T.waves.perWave * (this.wave - 1);
    const heavy = this.wave % 2 === 0;
    let n = 0;
    while (budget >= 1 && n < T.waves.maxAlive) {
      const hulk = budget >= 3.5 && (heavy ? this.rng.next() < 0.75 : this.rng.next() < 0.2);
      this.placeEnemy(hulk ? 'hulk' : 'raider');
      budget -= hulk ? 4 : 1;
      n++;
    }
  }

  private placeEnemy(type: 'raider' | 'hulk') {
    // Arrive ahead of the player, spread out, never inside a rock and never on top of them.
    for (let i = 0; i < 30; i++) {
      this.randomDir(v1).multiplyScalar(0.75).add(this.fwd).normalize();
      v1.y *= 0.5;
      v2.copy(this.player.pos).addScaledVector(v1.normalize(), this.rng.range(170, 260));
      if (v2.length() > T.arena.radius * 1.05) v2.setLength(T.arena.radius * 0.8);
      if (this.insideRock(v2, 14) || v2.distanceTo(this.player.pos) < 90) continue;
      if (this.enemies.some((e) => e.pos.distanceTo(v2) < 24)) continue;
      break;
    }
    spawnEnemy(this, type, v2);
  }
}

export { UP };
