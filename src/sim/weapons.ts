import { Vector3 } from 'three';
import { T } from '../tuning';
import type { Body, Enemy, Input, Mine, Module, Slot, WeaponKind } from './types';
import { segHit, shove, type World } from './world';

const a = new Vector3();
const b = new Vector3();
const c = new Vector3();
const dir = new Vector3();
const muzzle = new Vector3();

/** How far each mount sits from the centreline. */
const SIDE = [-1.4, 1.4, -2.7, 2.7];

export const isHot = (s: Slot) => s.heat >= T.heat.hot;

const muzzlePos = (w: World, side = 0) =>
  muzzle.copy(w.player.pos).addScaledVector(w.fwd, 3).addScaledVector(w.right, side);

export interface MountPlan { slot: number; action: 'mount' | 'refill' | 'replace' }

/** Where a weapon of this kind would go, or null if every mount is busy. The HUD shows the same answer before it happens. */
export function planMount(slots: readonly (Slot | null)[], kind: WeaponKind): MountPlan | null {
  const free = slots.findIndex((s) => s === null);
  if (free >= 0) return { slot: free, action: 'mount' };
  const same = slots.findIndex((s) => s!.kind === kind && s!.ammo < s!.max);
  if (same >= 0) return { slot: same, action: 'refill' };
  // A burnt-out weapon is thrown clear to make room for the fresh one.
  const spent = slots.findIndex((s) => s!.ammo <= 0);
  return spent >= 0 ? { slot: spent, action: 'replace' } : null;
}

export const mountShots = (kind: WeaponKind, charge: number) => Math.max(1, Math.round(T[kind].ammo * charge));

/** Put a torn-off weapon to use. Returns false if there's nowhere for it to go. */
export function equip(w: World, o: Body): boolean {
  const kind = o.weapon!, slots = w.player.slots, max = T[kind].ammo, ammo = mountShots(kind, o.charge);
  const plan = planMount(slots, kind);
  if (!plan) return false;
  if (plan.action === 'replace') throwSlot(w, plan.slot);
  const same = slots[plan.slot];
  slots[plan.slot] = same
    ? { ...same, ammo: Math.min(max, same.ammo + ammo) }
    : { kind, ammo, max, cooldown: 0.15, charge: 0, heat: 0 };
  o.dead = true;
  o.held = false;
  w.emit({ t: 'equip', kind, slot: plan.slot });
  return true;
}

export function throwBody(w: World, o: Body, bomb: boolean) {
  o.held = false;
  o.bomb = bomb;
  o.thrown = 2.6;
  o.life = 2.7;
  o.target = w.pickModule(9, 260)?.module ?? null;
  w.aimPoint(a);
  o.vel.subVectors(o.target ? o.target.world : a, o.pos).normalize().multiplyScalar(T.tether.throwSpeed).addScaledVector(w.player.vel, 0.35);
  o.spin.set(w.rng.range(-9, 9), w.rng.range(-9, 9), w.rng.range(-9, 9));
  w.emit({ t: 'throw', pos: o.pos.clone(), bomb });
}

function throwSlot(w: World, i: number) {
  const s = w.player.slots[i]!;
  w.player.slots[i] = null;
  const o = w.addBody(s.kind, muzzlePos(w, SIDE[i]), w.player.vel, 1.6, 3);
  throwBody(w, o, true);
}

export function updateWeapons(w: World, input: Input, dt: number) {
  const p = w.player;
  p.quiet = Math.max(0, p.quiet - dt);
  for (let i = 0; i < p.slots.length; i++) {
    const s = p.slots[i];
    if (!s) continue;
    // Guns cool to whatever the space around them is, accelerated by cryo-methane ice biomes.
    const ambient = w.heat * T.heat.ambient;
    s.heat = s.heat > ambient ? Math.max(ambient, s.heat - T.heat.cool * w.regionCooling * dt) : Math.min(ambient, s.heat + T.heat.warm * dt);
    s.cooldown = Math.max(0, s.cooldown - dt);
    const held = input.fire[i], pressed = held && !w.prev.fire[i], released = !held && w.prev.fire[i];
    if (s.ammo <= 0) {
      if (pressed) { throwSlot(w, i); p.quiet = 0.25; }
      continue;
    }
    const side = SIDE[i], hot = isHot(s), boost = hot ? T.heat.damage : 1;
    let fired = false;
    if (s.kind === 'rail') {
      if (held && s.cooldown <= 0) {
        s.charge = Math.min(1, s.charge + dt / T.rail.chargeTime);
        p.quiet = 0.2;
      } else if (released && s.charge > 0.3) {
        const from = muzzlePos(w, side).clone();
        const pick = w.pickModule(T.aim.railAssistDeg, T.rail.length);
        dir.subVectors(pick ? pick.module.world : w.aimPoint(a), from).normalize();
        fireRail(w, from, dir, 0, s.charge, boost);
        p.vel.addScaledVector(w.fwd, -T.rail.recoil * s.charge);
        s.cooldown = 0.25;
        s.charge = 0;
        fired = true;
      } else if (!held) s.charge = 0;
    } else if (held && s.cooldown <= 0) {
      if (s.kind === 'flak') {
        const from = muzzlePos(w, side).clone();
        dir.subVectors(w.aimPoint(a), from).normalize();
        fireFlak(w, from, dir, p.vel, 0, boost);
        p.vel.addScaledVector(w.fwd, -T.flak.recoil);
        s.cooldown = T.flak.cooldown;
      } else {
        const from = muzzlePos(w, side).clone();
        dir.subVectors(w.aimPoint(a), from).normalize();
        launchMine(w, from, a.copy(dir).multiplyScalar(T.mine.speed).addScaledVector(p.vel, 0.6), 0, boost);
        s.cooldown = T.mine.cooldown;
      }
      fired = true;
    }
    if (fired) {
      p.quiet = 0.25;
      s.heat = Math.min(1, s.heat + T.heat[s.kind]);
      s.ammo = Math.max(0, s.ammo - (hot ? 2 : 1));
      if (s.ammo <= 0) {
        s.charge = 0;
        w.emit({ t: 'critical', slot: i });
      }
    }
  }
}

/** The gun you always have. Fires on trigger press, or automatically under the crosshair when `autoFire` is enabled. */
export function firePulse(w: World, input: Input, dt: number) {
  const p = w.player;
  p.pulseCd -= dt;
  const manual = input.fire.some((f, i) => f && !p.slots[i]);
  const auto = w.autoFire && !!w.assist;
  // Hold fire while tearing a part off, or the gun would destroy the ship you're robbing.
  const robbing = w.tether.module !== null;
  if (p.pulseCd > 0 || p.quiet > 0 || robbing || !(auto || manual)) return;
  p.pulseCd = 1 / T.pulse.rate;
  const side = Math.floor(w.time * T.pulse.rate) % 2 ? 1.1 : -1.1;
  const from = muzzlePos(w, side);
  if (w.assist) {
    const { enemy, module } = w.assist;
    const lead = module.world.distanceTo(from) / T.pulse.speed;
    dir.copy(module.world).addScaledVector(enemy.vel, lead).sub(from).normalize();
  } else dir.subVectors(w.aimPoint(a), from).normalize();
  w.shots.push({
    pos: from.clone(), vel: dir.clone().multiplyScalar(T.pulse.speed), life: T.pulse.life,
    damage: T.pulse.damage, owner: 0, kind: 'pulse', target: w.assist?.module ?? null,
  });
  w.emit({ t: 'pulse', pos: from.clone(), dir: dir.clone() });
}

export function fireFlak(w: World, from: Vector3, d: Vector3, inherit: Vector3, owner: number, boost = 1, o?: { pellets: number; speed: number; life: number; spread: number }) {
  const f = T.flak, r = T.raider, mine = owner === 0;
  const count = o?.pellets ?? (mine ? f.pellets : r.pellets), spread = o?.spread ?? (mine ? f.spread : r.spread), speed = o?.speed ?? (mine ? f.speed : r.pelletSpeed * (1 + 0.45 * w.threat));
  for (let i = 0; i < count; i++) {
    w.randomDir(c).multiplyScalar(spread * Math.sqrt(w.rng.next())).add(d).normalize();
    w.shots.push({
      pos: from.clone(), vel: c.clone().multiplyScalar(speed * w.rng.range(0.9, 1.1)).addScaledVector(inherit, mine ? 1 : 0.35),
      life: (o?.life ?? (mine ? f.life : r.pelletLife)) * w.rng.range(0.85, 1.15),
      damage: mine ? f.damage * boost : r.pelletDamage, owner, kind: 'pellet', target: null,
    });
  }
  if (mine) {
    // A flak burst also sweeps incoming fire out of the air.
    for (const s of w.shots) {
      if (s.owner === 0) continue;
      a.subVectors(s.pos, from);
      const dist = a.length();
      if (dist < f.clearRange && a.dot(d) > dist * 0.86) {
        s.life = 0;
        w.emit({ t: 'spark', pos: s.pos.clone(), dir: d.clone(), kind: 'hull' });
      }
    }
  }
  w.emit({ t: 'flak', pos: from.clone(), dir: d.clone(), owner, hot: boost > 1 });
}

/** Walks the shot forward in short segments so gravity mines can bend it. */
export function fireRail(w: World, from: Vector3, d: Vector3, owner: number, power: number, boost = 1) {
  w.hullHits.clear();
  const step = 6, path = [from.clone()], heading = d.clone(), at = from.clone(), next = new Vector3();
  const hit = new Set<Module | Body | 'player'>();
  for (let i = 0; i < T.rail.length / step; i++) {
    for (const m of w.mines) {
      if (m.arm > 0 || m.dead) continue;
      a.subVectors(m.pos, at);
      const dist = Math.max(7, a.length());
      if (dist < T.mine.radius) heading.addScaledVector(a.divideScalar(dist), (T.mine.railBend * step) / (dist * dist));
    }
    heading.normalize();
    next.copy(at).addScaledVector(heading, step);
    let stop = 2, wall = 0;
    for (const r of w.asteroids) {
      const t = segHit(at, next, r.pos, r.radius);
      if (t >= 0) stop = Math.min(stop, t);
    }
    for (const e of w.enemies) {
      if (e.dead || e.id === owner || segHit(at, next, e.pos, e.reach + 4) < 0) continue;
      for (const m of [...e.modules]) {
        const into = segHit(at, next, m.world, m.radius + T.rail.width);
        if (hit.has(m) || into < 0) continue;
        hit.add(m);
        w.emit({ t: 'spark', pos: at.clone().lerp(next, into), dir: heading.clone().negate(), kind: 'hull', on: e.id, by: 'rail', mine: owner === 0 });
        w.hitModule(e, m, T.rail.damage * power * boost, owner === 0, 'rail');
        e.vel.addScaledVector(heading, shove(e, 25, 4));
      }
      // A great hull stops it dead.
      for (const b of e.hull ?? []) { const t = segHit(at, next, b.world, b.r * 0.9); if (t < 0 || t >= stop) continue; stop = t; wall = e.id; if (!w.hullHits.has(e.id)) { w.hullHits.add(e.id); w.hitModule(e, e.modules.find((m) => m.kind === 'core')!, T.rail.damage * power * boost * 0.35, owner === 0, 'rail'); } }
    }
    for (const o of w.bodies) {
      if (o.dead || o.held || hit.has(o) || segHit(at, next, o.pos, o.radius + 0.6) < 0) continue;
      hit.add(o);
      if (!o.weapon) { o.dead = true; w.emit({ t: 'impact', pos: o.pos.clone(), radius: o.radius }); }
    }
    if (owner !== 0 && !hit.has('player') && segHit(at, next, w.player.pos, T.player.radius + 0.5) >= 0) {
      hit.add('player');
      w.hurtPlayer(T.hulk.railDamage * power, from, 'rail');
    }
    if (stop <= 1) {
      at.lerp(next, stop);
      path.push(at.clone());
      w.emit({ t: 'spark', pos: at.clone(), dir: heading.clone().negate(), kind: wall ? 'hull' : 'rock', on: wall || undefined, by: 'rail', mine: owner === 0 });
      break;
    }
    at.copy(next);
    path.push(at.clone());
  }
  w.emit({ t: 'rail', path, owner, power, hot: boost > 1 });
}

export function launchMine(w: World, from: Vector3, vel: Vector3, owner: number, power = 1) {
  w.mines.push({ id: w.nextId++, pos: from.clone(), vel: vel.clone(), owner, arm: T.mine.arm, power, life: T.mine.life, dead: false });
  w.emit({ t: 'mineLaunch', pos: from.clone(), owner });
}

export function updateMines(w: World, dt: number) {
  const g = T.mine;
  const pull = (m: Mine, pos: Vector3, vel: Vector3, k: number) => {
    a.subVectors(m.pos, pos);
    const d = a.length();
    if (d > g.radius || d < 0.01) return;
    // Stronger towards the middle, capped so nothing gets flung to infinity.
    vel.addScaledVector(a.divideScalar(d), Math.min(260, (g.pull / Math.max(d, 8)) * (1 - d / g.radius)) * k * m.power * dt);
  };
  for (const m of w.mines) {
    if (m.dead) continue;
    m.pos.addScaledVector(m.vel, dt);
    for (const r of w.asteroids) if (m.pos.distanceTo(r.pos) < r.radius + 1.5) {
      m.pos.sub(r.pos).setLength(r.radius + 1.5).add(r.pos);
      m.vel.set(0, 0, 0);
    }
    if (m.arm > 0) {
      if ((m.arm -= dt) <= 0) w.emit({ t: 'mineArm', pos: m.pos.clone() });
      continue;
    }
    m.vel.multiplyScalar(Math.exp(-3 * dt));
    m.life -= dt;
    for (const e of w.enemies) if (!e.dead && e.id !== m.owner) pull(m, e.pos, e.vel, shove(e, 1.5, 0.35));
    for (const o of w.bodies) if (!o.held) pull(m, o.pos, o.vel, 1);
    for (const s of w.shots) if (s.owner !== m.owner) pull(m, s.pos, s.vel, 2.2);
    if (m.owner !== 0 && !w.player.dead) pull(m, w.player.pos, w.player.vel, 0.55);
    if (m.life <= 0) {
      m.dead = true;
      w.blast(m.pos, g.blastRadius, g.blast * m.power, m.owner === 0, 'mine');
    }
  }
}

export function updateShots(w: World, dt: number) {
  const p = w.player;
  for (const s of w.shots) {
    if ((s.life -= dt) <= 0) continue;
    if (s.target && s.kind === 'pulse') {
      const speed = s.vel.length();
      a.subVectors(s.target.world, s.pos).normalize();
      s.vel.addScaledVector(a, speed * 4 * dt).setLength(speed);
    }
    b.copy(s.pos).addScaledVector(s.vel, dt);
    let t = 2, enemy: Enemy | null = null, module: Module | null = null, rock = false, body: Body | null = null, player = false;
    for (const r of w.asteroids) {
      const h = segHit(s.pos, b, r.pos, r.radius);
      if (h >= 0 && h < t) { t = h; rock = true; }
    }
    for (const e of w.enemies) {
      if (e.dead || e.id === s.owner || segHit(s.pos, b, e.pos, e.reach + 2) < 0) continue;
      // Guided pulses only touch the part you picked, so the hull never soaks up shots meant for its gun.
      const only = s.kind === 'pulse' && s.target && e.modules.includes(s.target) ? s.target : null;
      for (const m of e.modules) {
        if (only && m !== only) continue;
        const h = segHit(s.pos, b, m.world, m.radius + 0.35);
        if (h >= 0 && h < t) { t = h; enemy = e; module = m; rock = false; }
      }
      // Guided pulses go for the part you picked; anything else spends itself on the plating.
      if (!only) for (const o of e.hull ?? []) { const h = segHit(s.pos, b, o.world, o.r * 0.95); if (h >= 0 && h < t) { t = h; enemy = e; module = null; rock = false; } }
    }
    for (const o of w.bodies) {
      if (o.dead || o.held || o.weapon || o.thrown > 0) continue;
      const h = segHit(s.pos, b, o.pos, o.radius);
      if (h >= 0 && h < t) { t = h; body = o; enemy = module = null; rock = false; }
    }
    if (s.owner !== 0 && !p.dead) {
      const h = segHit(s.pos, b, p.pos, T.player.radius);
      if (h >= 0 && h < t) { t = h; player = true; enemy = module = body = null; rock = false; }
    }
    if (t > 1) { s.pos.copy(b); continue; }
    s.pos.lerp(b, t);
    s.life = 0;
    dir.copy(s.vel).normalize().negate();
    if (player) w.hurtPlayer(s.damage, c.copy(s.pos).addScaledVector(dir, 20), 'flak');
    else if (enemy && module) w.hitModule(enemy, module, s.damage, s.owner === 0, s.kind);
    else if (enemy) w.hitModule(enemy, enemy.modules.find((m) => m.kind === 'core')!, s.damage * 0.12, s.owner === 0, s.kind);
    else if (body) body.vel.addScaledVector(s.vel, 0.02);
    w.emit({ t: 'spark', pos: s.pos.clone(), dir: dir.clone(), kind: rock || body ? 'rock' : player ? 'shield' : 'hull', on: enemy?.id, by: s.kind, mine: s.owner === 0 });
  }
  w.shots = w.shots.filter((s) => s.life > 0);
}
