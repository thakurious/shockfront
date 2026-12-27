import { Vector3 } from 'three';
import { T } from '../tuning';
import { resolveStats, weaponMaxAmmo } from './arsenal';
import type { Body, Enemy, Input, Mine, Module, Slot, WeaponKind, WeaponSpec } from './types';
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

export const mountShots = (kind: WeaponKind, charge: number, spec?: WeaponSpec) => Math.max(1, Math.round(weaponMaxAmmo(kind, spec) * charge));

/** Put a torn-off weapon to use. Returns false if there's nowhere for it to go. */
export function equip(w: World, o: Body): boolean {
  const kind = o.weapon!, slots = w.player.slots, max = weaponMaxAmmo(kind, o.spec), ammo = mountShots(kind, o.charge, o.spec);
  const plan = planMount(slots, kind);
  if (!plan) return false;
  if (plan.action === 'replace') throwSlot(w, plan.slot);
  const same = slots[plan.slot];
  slots[plan.slot] = same
    ? { ...same, ammo: Math.min(same.max, same.ammo + ammo), spec: o.spec ?? same.spec }
    : { kind, ammo, max, cooldown: 0.15, charge: 0, heat: 0, spec: o.spec };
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
    const side = SIDE[i], hot = isHot(s), boost = hot ? T.heat.damage : 1, st = resolveStats(s.kind, s.spec);
    let fired = false;
    if (s.kind === 'rail') {
      if (held && s.cooldown <= 0) {
        s.charge = Math.min(1, s.charge + dt / T.rail.chargeTime);
        p.quiet = 0.2;
      } else if (released && s.charge > 0.3) {
        const from = muzzlePos(w, side).clone();
        const pick = w.pickModule(T.aim.railAssistDeg, st.range);
        dir.subVectors(pick ? pick.module.world : w.aimPoint(a), from).normalize();
        fireRail(w, from, dir, 0, s.charge, boost, s.spec);
        p.vel.addScaledVector(w.fwd, -st.recoil * s.charge);
        s.cooldown = st.cooldown;
        s.charge = 0;
        fired = true;
      } else if (!held) s.charge = 0;
    } else if (held && s.cooldown <= 0) {
      const from = muzzlePos(w, side).clone();
      dir.subVectors(w.aimPoint(a, st.range), from).normalize();
      switch (s.kind) {
        case 'flak':
          fireFlak(w, from, dir, p.vel, 0, boost, { pellets: st.pellets, speed: st.speed, life: st.life, spread: st.spread, damage: st.damage, spec: s.spec });
          p.vel.addScaledVector(w.fwd, -st.recoil);
          break;
        case 'mine':
          launchMine(w, from, a.copy(dir).multiplyScalar(st.speed).addScaledVector(p.vel, 0.6), 0, boost);
          break;
        case 'rotary':
        case 'repeater':
        case 'harpoon':
          fireKinetic(w, from, dir, p.vel, 0, s.kind, boost, s.spec);
          p.vel.addScaledVector(w.fwd, -st.recoil);
          break;
        case 'swarm':
          fireSwarm(w, from, dir, p.vel, 0, boost, s.spec);
          p.vel.addScaledVector(w.fwd, -st.recoil);
          break;
        case 'mortar':
          fireMortar(w, from, dir, p.vel, 0, boost, s.spec);
          p.vel.addScaledVector(w.fwd, -st.recoil);
          break;
        case 'lance': {
          const pick = w.pickModule(3.4, st.range);
          if (pick) dir.subVectors(pick.module.world, from).normalize();
          fireLance(w, from, dir, 0, boost, s.spec);
          p.vel.addScaledVector(w.fwd, -st.recoil);
          break;
        }
        case 'arc':
          fireArc(w, from, dir, 0, boost, s.spec);
          p.vel.addScaledVector(w.fwd, -st.recoil);
          break;
      }
      s.cooldown = st.cooldown;
      fired = true;
    }
    if (fired) {
      p.quiet = 0.25;
      s.heat = Math.min(1, s.heat + st.heat);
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

export function fireFlak(w: World, from: Vector3, d: Vector3, inherit: Vector3, owner: number, boost = 1, o?: { pellets: number; speed: number; life: number; spread: number; damage?: number; spec?: WeaponSpec }) {
  const f = T.flak, r = T.raider, mine = owner === 0;
  const st = o?.spec ? resolveStats('flak', o.spec) : null;
  const count = o?.pellets ?? (mine ? f.pellets : r.pellets), spread = o?.spread ?? (mine ? f.spread : r.spread), speed = o?.speed ?? (mine ? f.speed : r.pelletSpeed * (1 + 0.45 * w.threat));
  for (let i = 0; i < count; i++) {
    w.randomDir(c).multiplyScalar(spread * Math.sqrt(w.rng.next())).add(d).normalize();
    w.shots.push({
      pos: from.clone(), vel: c.clone().multiplyScalar(speed * w.rng.range(0.9, 1.1)).addScaledVector(inherit, mine ? 1 : 0.35),
      life: (o?.life ?? (mine ? f.life : r.pelletLife)) * w.rng.range(0.85, 1.15),
      damage: mine ? (o?.damage ?? f.damage) * boost : r.pelletDamage, owner, kind: 'pellet', target: null,
      payload: o?.spec?.payload, ricochet: st?.ricochet, knockback: st?.knockback, siphon: st?.siphon,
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
  w.emit({ t: 'flak', pos: from.clone(), dir: d.clone(), owner, hot: boost > 1, weapon: 'flak' });
}

/** Kinetic stream / precision / heavy armor-cracking bolt weapons (`rotary`, `repeater`, `harpoon`). */
export function fireKinetic(w: World, from: Vector3, d: Vector3, inherit: Vector3, owner: number, kind: 'rotary' | 'repeater' | 'harpoon', boost = 1, spec?: WeaponSpec) {
  const st = resolveStats(kind, spec), mine = owner === 0;
  const count = st.pellets;
  for (let i = 0; i < count; i++) {
    w.randomDir(c).multiplyScalar(st.spread * Math.sqrt(w.rng.next())).add(d).normalize();
    const speed = mine ? st.speed : (kind === 'harpoon' ? 185 : 138) * (1 + 0.35 * w.threat);
    w.shots.push({
      pos: from.clone(), vel: c.clone().multiplyScalar(speed).addScaledVector(inherit, mine ? 0.85 : 0.3),
      life: mine ? st.life : 1.15, damage: mine ? st.damage * boost : kind === 'harpoon' ? 11 : kind === 'repeater' ? 4.8 : 3.4,
      owner, kind, target: mine && kind !== 'rotary' ? w.assist?.module ?? null : null,
      payload: spec?.payload ?? (kind === 'harpoon' ? 'ap' : undefined),
      ricochet: st.ricochet, knockback: kind === 'harpoon' ? Math.max(2.6, st.knockback * 1.6) : st.knockback, siphon: st.siphon,
    });
  }
  w.emit({ t: 'flak', pos: from.clone(), dir: d.clone(), owner, hot: boost > 1, weapon: kind });
}

/** Salvo of corkscrewing homing micro-missiles (`swarm`). */
export function fireSwarm(w: World, from: Vector3, d: Vector3, inherit: Vector3, owner: number, boost = 1, spec?: WeaponSpec) {
  const st = resolveStats('swarm', spec), mine = owner === 0;
  const target = mine ? (w.assist?.enemy ?? w.enemies.filter((e) => !e.dead && e.pos.distanceTo(from) < st.range).sort((x, y) => x.pos.distanceTo(from) - y.pos.distanceTo(from))[0] ?? null) : null;
  const count = mine ? st.pellets : Math.min(3, st.pellets);
  for (let i = 0; i < count; i++) {
    w.randomDir(c).multiplyScalar(st.spread).add(d).normalize();
    const speed = mine ? st.speed : 112;
    w.shots.push({
      pos: from.clone(), vel: c.clone().multiplyScalar(speed * w.rng.range(0.88, 1.12)).addScaledVector(inherit, mine ? 0.65 : 0.25),
      life: (mine ? st.life : 1.35) * w.rng.range(0.88, 1.15), damage: mine ? st.damage * boost : 4.2,
      owner, kind: 'missile', target: mine ? w.assist?.module ?? null : null, homing: target,
      payload: spec?.payload, knockback: st.knockback, siphon: st.siphon,
    });
  }
  w.emit({ t: 'flak', pos: from.clone(), dir: d.clone(), owner, hot: boost > 1, weapon: 'swarm' });
}

/** Superheated slow plasma orb with large splash blast (`mortar`). */
export function fireMortar(w: World, from: Vector3, d: Vector3, inherit: Vector3, owner: number, boost = 1, spec?: WeaponSpec) {
  const st = resolveStats('mortar', spec), mine = owner === 0;
  for (let i = 0; i < st.pellets; i++) {
    w.randomDir(c).multiplyScalar(st.spread).add(d).normalize();
    w.shots.push({
      pos: from.clone(), vel: c.clone().multiplyScalar(mine ? st.speed : 96).addScaledVector(inherit, mine ? 0.7 : 0.25),
      life: mine ? st.life : 1.65, damage: mine ? st.damage * boost : 14, owner, kind: 'mortar', target: null,
      blast: (mine ? st.blastRadius : 22) * (boost > 1 ? 1.2 : 1), payload: spec?.payload ?? 'incendiary', knockback: st.knockback, siphon: st.siphon,
    });
  }
  w.emit({ t: 'flak', pos: from.clone(), dir: d.clone(), owner, hot: boost > 1, weapon: 'mortar' });
}

/** Searing instant thermal cutting beam (`lance`) — slices armor plates & capital hulls cleanly. */
export function fireLance(w: World, from: Vector3, d: Vector3, owner: number, boost = 1, spec?: WeaponSpec) {
  const st = resolveStats('lance', spec), mine = owner === 0;
  const end = from.clone().addScaledVector(d, st.range);
  let bestT = 1, hitEnemy: Enemy | null = null, hitMod: Module | null = null, hitPlayer = false, hitRock = false;
  for (const r of w.asteroids) {
    const t = segHit(from, end, r.pos, r.radius);
    if (t >= 0 && t < bestT) { bestT = t; hitRock = true; }
  }
  for (const e of w.enemies) {
    if (e.dead || e.id === owner || segHit(from, end, e.pos, e.reach + 3) < 0) continue;
    for (const m of e.modules) {
      const t = segHit(from, end, m.world, m.radius + 1.4);
      if (t >= 0 && t < bestT) { bestT = t; hitEnemy = e; hitMod = m; hitRock = false; }
    }
    for (const h of e.hull ?? []) {
      const t = segHit(from, end, h.world, h.r * 0.92);
      if (t >= 0 && t < bestT) { bestT = t; hitEnemy = e; hitMod = e.modules.find((m) => m.kind === 'core') ?? null; hitRock = false; }
    }
  }
  if (!mine && !w.player.dead) {
    const t = segHit(from, end, w.player.pos, T.player.radius + 0.6);
    if (t >= 0 && t < bestT) { bestT = t; hitPlayer = true; hitEnemy = hitMod = null; hitRock = false; }
  }
  const hitPos = from.clone().lerp(end, bestT);
  if (hitPlayer) w.hurtPlayer(11 * boost, from, 'rail');
  else if (hitEnemy && hitMod) {
    w.hitModule(hitEnemy, hitMod, st.damage * boost, mine, 'lance', spec?.payload ?? 'incendiary');
    if (mine && st.siphon > 0) w.giveShield(st.siphon);
  }
  if (bestT < 1) {
    w.emit({ t: 'spark', pos: hitPos.clone(), dir: d.clone().negate(), kind: hitRock ? 'rock' : hitPlayer ? 'shield' : 'hull', on: hitEnemy?.id, by: 'lance', mine });
  }
  w.emit({ t: 'rail', path: [from.clone(), hitPos], owner, power: 0.72 * boost, hot: boost > 1, beam: 'lance' });
}

/** Chaining EMP arc discharger (`arc`) — leaps between nearby enemies & strips shields/emitters. */
export function fireArc(w: World, from: Vector3, d: Vector3, owner: number, boost = 1, spec?: WeaponSpec) {
  const st = resolveStats('arc', spec), mine = owner === 0;
  const path: Vector3[] = [from.clone()];
  const hit = new Set<number>();
  let cur = from.clone();
  if (mine) {
    // Primary target near crosshair cone, then chain up to 2 nearby hostiles!
    let first: { enemy: Enemy; module: Module } | null = w.pickModule(12, st.range);
    if (!first) {
      let bestD = st.range;
      for (const e of w.enemies) {
        if (e.dead) continue;
        const dd = e.pos.distanceTo(from);
        if (dd < bestD && a.subVectors(e.pos, from).normalize().dot(d) > 0.82) {
          bestD = dd; first = { enemy: e, module: e.modules.find((m) => m.kind === 'emitter') ?? e.modules[0] };
        }
      }
    }
    if (first) {
      let target: { enemy: Enemy; module: Module } | null = first;
      for (let hop = 0; hop < 3 && target; hop++) {
        const { enemy, module } = target;
        hit.add(enemy.id);
        const hopPos = module.world.clone();
        // Add jagged midpoint vertex so the lightning bolt crackles across space!
        const mid = cur.clone().lerp(hopPos, 0.5).addScaledVector(w.randomDir(c), Math.min(14, cur.distanceTo(hopPos) * 0.14));
        path.push(mid, hopPos);
        w.hitModule(enemy, module, st.damage * boost * (1 - hop * 0.22), true, 'arc', spec?.payload ?? 'emp');
        if (st.siphon > 0) w.giveShield(st.siphon * 0.6);
        w.emit({ t: 'spark', pos: hopPos.clone(), dir: a.subVectors(cur, hopPos).normalize().clone(), kind: 'hull', on: enemy.id, by: 'arc', mine: true });
        cur = hopPos;
        // Find next closest enemy within 135u
        let next: Enemy | null = null, best = 135;
        for (const o of w.enemies) {
          if (o.dead || hit.has(o.id)) continue;
          const dd = o.pos.distanceTo(cur);
          if (dd < best) { best = dd; next = o; }
        }
        target = next ? { enemy: next, module: next.modules.find((m) => m.kind === 'emitter') ?? next.modules[0] } : null;
      }
    } else {
      const tip = from.clone().addScaledVector(d, st.range * 0.72);
      path.push(from.clone().lerp(tip, 0.5).addScaledVector(w.randomDir(c), 9), tip);
    }
  } else {
    // Enemy arc discharges along its aimed direction — dodging sideways avoids it cleanly!
    const tip = from.clone().addScaledVector(d, st.range * 0.75);
    const hitT = !w.player.dead ? segHit(from, tip, w.player.pos, T.player.radius + 1.4) : -1;
    const end = hitT >= 0 ? from.clone().lerp(tip, hitT) : tip;
    path.push(from.clone().lerp(end, 0.5).addScaledVector(w.randomDir(c), 7), end);
    if (hitT >= 0) w.hurtPlayer(11 * boost, from, 'flak');
  }
  w.emit({ t: 'rail', path, owner, power: 0.85 * boost, hot: boost > 1, beam: 'arc' });
}

/** Walks the shot forward in short segments so gravity mines can bend it. */
export function fireRail(w: World, from: Vector3, d: Vector3, owner: number, power: number, boost = 1, spec?: WeaponSpec) {
  w.hullHits.clear();
  const st = resolveStats('rail', spec);
  const step = 6, path = [from.clone()], heading = d.clone(), at = from.clone(), next = new Vector3();
  const hit = new Set<Module | Body | 'player'>();
  for (let i = 0; i < st.range / step; i++) {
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
        w.hitModule(e, m, st.damage * power * boost, owner === 0, 'rail', spec?.payload);
        if (owner === 0 && st.siphon > 0) w.giveShield(st.siphon);
        e.vel.addScaledVector(heading, shove(e, 25, 4) * st.knockback);
      }
      // A great hull stops it dead.
      for (const b of e.hull ?? []) { const t = segHit(at, next, b.world, b.r * 0.9); if (t < 0 || t >= stop) continue; stop = t; wall = e.id; if (!w.hullHits.has(e.id)) { w.hullHits.add(e.id); w.hitModule(e, e.modules.find((m) => m.kind === 'core')!, st.damage * power * boost * 0.35, owner === 0, 'rail', spec?.payload); } }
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
  w.emit({ t: 'rail', path, owner, power, hot: boost > 1, beam: 'rail' });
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
    // Guided pulses & homing swarm micro-missiles curve smoothly toward targets.
    if (s.kind === 'missile') {
      const goal = s.owner === 0 ? (s.homing && !s.homing.dead ? s.homing.pos : s.target?.world ?? null) : (!p.dead ? p.pos : null);
      if (goal) {
        const speed = s.vel.length();
        a.subVectors(goal, s.pos).normalize();
        s.vel.addScaledVector(a, speed * (s.owner === 0 ? 5.2 : 1.35) * dt).setLength(speed);
      }
    } else if (s.target && (s.kind === 'pulse' || s.kind === 'repeater')) {
      const speed = s.vel.length();
      a.subVectors(s.target.world, s.pos).normalize();
      s.vel.addScaledVector(a, speed * (s.kind === 'pulse' ? 4 : 2.2) * dt).setLength(speed);
    }
    b.copy(s.pos).addScaledVector(s.vel, dt);
    let t = 2, enemy: Enemy | null = null, module: Module | null = null, rock: { pos: Vector3; radius: number } | null = null, body: Body | null = null, player = false;
    for (const r of w.asteroids) {
      const h = segHit(s.pos, b, r.pos, r.radius);
      if (h >= 0 && h < t) { t = h; rock = r; }
    }
    for (const e of w.enemies) {
      if (e.dead || e.id === s.owner || segHit(s.pos, b, e.pos, e.reach + 2) < 0) continue;
      // Guided pulses only touch the part you picked, so the hull never soaks up shots meant for its gun.
      const only = s.kind === 'pulse' && s.target && e.modules.includes(s.target) ? s.target : null;
      for (const m of e.modules) {
        if (only && m !== only) continue;
        const h = segHit(s.pos, b, m.world, m.radius + (s.kind === 'mortar' ? 1.8 : 0.35));
        if (h >= 0 && h < t) { t = h; enemy = e; module = m; rock = null; }
      }
      // Guided pulses go for the part you picked; anything else spends itself on the plating.
      if (!only) for (const o of e.hull ?? []) { const h = segHit(s.pos, b, o.world, o.r * 0.95); if (h >= 0 && h < t) { t = h; enemy = e; module = null; rock = null; } }
    }
    for (const o of w.bodies) {
      if (o.dead || o.held || o.weapon || o.thrown > 0) continue;
      const h = segHit(s.pos, b, o.pos, o.radius);
      if (h >= 0 && h < t) { t = h; body = o; enemy = module = null; rock = null; }
    }
    if (s.owner !== 0 && !p.dead) {
      const h = segHit(s.pos, b, p.pos, T.player.radius + (s.kind === 'mortar' ? 1.2 : 0));
      if (h >= 0 && h < t) { t = h; player = true; enemy = module = body = null; rock = null; }
    }
    if (t > 1) { s.pos.copy(b); continue; }
    s.pos.lerp(b, t);
    // Ricochet barrel mod bounces off asteroids cleanly!
    if (rock && s.ricochet && s.ricochet > 0) {
      s.ricochet--;
      const n = a.subVectors(s.pos, rock.pos).normalize();
      s.vel.reflect(n);
      s.pos.addScaledVector(n, 0.5);
      w.emit({ t: 'spark', pos: s.pos.clone(), dir: n.clone(), kind: 'rock', by: s.kind, mine: s.owner === 0 });
      continue;
    }
    s.life = 0;
    dir.copy(s.vel).normalize().negate();
    if (s.blast && s.blast > 0) {
      w.blast(s.pos, s.blast, s.damage, s.owner === 0, 'mortar', s.payload);
    } else if (player) {
      w.hurtPlayer(s.damage, c.copy(s.pos).addScaledVector(dir, 20), 'flak');
    } else if (enemy && module) {
      w.hitModule(enemy, module, s.damage, s.owner === 0, s.kind, s.payload);
      if (s.owner === 0 && s.siphon && s.siphon > 0) w.giveShield(s.siphon);
      if (s.knockback && s.knockback > 1) enemy.vel.addScaledVector(dir, -shove(enemy, 14, 3) * s.knockback);
    } else if (enemy) {
      w.hitModule(enemy, enemy.modules.find((m) => m.kind === 'core')!, s.damage * 0.12, s.owner === 0, s.kind, s.payload);
    } else if (body) {
      body.vel.addScaledVector(s.vel, 0.02);
    }
    w.emit({ t: 'spark', pos: s.pos.clone(), dir: dir.clone(), kind: rock || body ? 'rock' : player ? 'shield' : 'hull', on: enemy?.id, by: s.kind, mine: s.owner === 0 });
  }
  w.shots = w.shots.filter((s) => s.life > 0);
}
