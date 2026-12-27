import { Vector3 } from 'three';
import { T } from '../tuning';
import { equip, throwBody } from './weapons';
import type { Body, Enemy, Input, Module } from './types';
import { shove, approach, segHit, type World } from './world';
import { KIND } from './enemies';

const DEG = Math.PI / 180;
const a = new Vector3();
const b = new Vector3();

export type TetherTarget =
  | { kind: 'module'; enemy: Enemy; module: Module; pos: Vector3 }
  | { kind: 'body'; body: Body; pos: Vector3 }
  | { kind: 'swing'; enemy: Enemy | null; pos: Vector3 };

/**
 * What E would grab. Cracked parts beat loose weapons, which beat plain wreckage, which beats
 * swinging off a rock, so a busy screen still does what you meant.
 */
export function findTetherTarget(w: World): TetherTarget | null {
  let best: TetherTarget | null = null, bestScore = Infinity;
  const cone = T.tether.coneDeg * DEG, range = T.tether.range;
  const consider = (pos: Vector3, radius: number, bias: number, make: () => TetherTarget) => {
    a.subVectors(pos, w.eye);
    const d = a.length();
    if (d - radius > range || d < 0.5) return;
    const ang = Math.max(0, Math.acos(Math.max(-1, Math.min(1, a.dot(w.aim) / d))) - Math.atan(radius / d));
    if (ang > cone) return;
    const score = ang + d * 0.0006 + bias;
    if (score < bestScore) { bestScore = score; best = make(); }
  };
  for (const e of w.enemies) {
    if (e.dead) continue;
    for (const m of e.modules) if (m.cracked) consider(m.world, m.radius + 1, -1, () => ({ kind: 'module', enemy: e, module: m, pos: m.world }));
    if (!KIND[e.type].light && !e.hull) consider(e.pos, e.radius, 0.6, () => ({ kind: 'swing', enemy: e, pos: e.pos }));
  }
  for (const o of w.bodies) if (!o.dead && !o.held && o.thrown <= 0) consider(o.pos, o.radius, o.weapon ? -0.5 : 0, () => ({ kind: 'body', body: o, pos: o.pos }));
  if (best) return best;

  // Nothing to grab: anchor to rock where the crosshair actually touches it.
  b.copy(w.eye).addScaledVector(w.aim, range);
  let near = 2;
  for (const r of w.asteroids) {
    const t = segHit(w.eye, b, r.pos, r.radius);
    if (t >= 0 && t < near) {
      near = t;
      const p = new Vector3().copy(w.eye).addScaledVector(w.aim, range * t);
      p.sub(r.pos).setLength(r.radius).add(r.pos);
      best = { kind: 'swing', enemy: null, pos: p };
    }
  }
  return best;
}

function cut(w: World, silent = false) {
  const t = w.tether;
  if (t.body) t.body.held = false;
  t.mode = 'idle';
  t.enemy = t.module = t.body = null;
  t.strain = 0;
  if (!silent) w.emit({ t: 'tetherCut' });
}

export function updateTether(w: World, input: Input, dt: number) {
  const t = w.tether, p = w.player, pressed = input.tether && !w.prev.tether;

  switch (t.mode) {
    case 'idle': {
      if (!pressed) return;
      const target = findTetherTarget(w);
      if (!target) { w.emit({ t: 'tetherMiss' }); return; }
      t.enemy = target.kind === 'body' ? null : target.enemy;
      t.module = target.kind === 'module' ? target.module : null;
      t.body = target.kind === 'body' ? target.body : null;
      // Hull anchors follow the ship they're stuck to.
      t.anchor.copy(target.pos);
      t.mode = 'fly';
      t.t = 0;
      t.strain = 0;
      t.tip.copy(p.pos);
      w.emit({ t: 'tetherFire' });
      return;
    }

    case 'fly': {
      if (!input.tether && !t.body) return cut(w);
      if (t.enemy?.dead || t.body?.dead) return cut(w);
      const goal = t.module ? t.module.world : t.body ? t.body.pos : t.enemy ? t.enemy.pos : t.anchor;
      const d = Math.max(1, goal.distanceTo(p.pos));
      t.t += (T.tether.speed * dt) / d;
      t.tip.lerpVectors(p.pos, goal, Math.min(1, t.t));
      if (t.t < 1) return;
      t.length = d;
      t.mode = t.module ? 'rip' : t.body ? 'reel' : 'swing';
      w.emit({ t: 'tetherLatch', pos: goal.clone() });
      return;
    }

    case 'rip': {
      const e = t.enemy!, m = t.module!;
      if (e.dead) {
        // The ship died on the line. If its part survived, keep hold of it.
        const loose = w.bodies.find((o) => !o.dead && o.pos.distanceTo(m.world) < 4 && o.shape === m.kind);
        if (!loose) return cut(w);
        t.enemy = t.module = null;
        t.body = loose;
        t.mode = 'reel';
        return;
      }
      if (!input.tether) return cut(w);
      t.tip.copy(m.world);
      a.subVectors(p.pos, m.world);
      const d = a.length();
      if (d > T.tether.breakLength) return cut(w);
      a.divideScalar(d || 1);
      const away = b.subVectors(p.vel, e.vel).dot(a);
      t.strain += dt * (T.tether.ripBase + T.tether.ripPull * Math.max(0, away));
      // The line pulls on both ends; light ships get dragged, you get slowed.
      e.vel.addScaledVector(a, shove(e, 34, 5) * dt);
      if (d > t.length + 12) p.vel.addScaledVector(a, -Math.min(60, (d - t.length) * 1.5) * dt);
      if (t.strain >= 1) rip(w, e, m, a);
      return;
    }

    case 'reel': {
      const o = t.body!;
      if (o.dead) return cut(w);
      a.subVectors(p.pos, o.pos);
      const d = a.length();
      t.tip.copy(o.pos);
      const want = Math.min(T.tether.reelSpeed, 40 + d * 5);
      b.copy(a).divideScalar(d || 1).multiplyScalar(want).add(p.vel);
      o.vel.lerp(b, approach(9, dt));
      if (d > 9) return;
      if (o.weapon && equip(w, o)) return cut(w, true);
      o.held = true;
      o.life = Math.max(o.life, 20);
      t.mode = 'hold';
      w.emit({ t: 'catch' });
      return;
    }

    case 'hold': {
      const o = t.body!;
      if (o.dead) return cut(w);
      t.tip.copy(o.pos);
      if (o.weapon && equip(w, o)) return cut(w, true);
      if (pressed) {
        t.mode = 'idle';
        t.body = null;
        throwBody(w, o, false);
        return;
      }
      // Carried on a springy line below and beside the ship, so hard turns swing it like a wrecking ball.
      a.copy(p.pos).addScaledVector(w.right, 5.5).addScaledVector(w.up, -1.5).addScaledVector(w.fwd, 1);
      b.subVectors(a, o.pos);
      if (b.length() > 24) o.pos.copy(a).addScaledVector(b.normalize(), -24);
      b.subVectors(a, o.pos);
      o.vel.addScaledVector(b, 90 * dt);
      o.vel.lerp(p.vel, approach(9, dt));
      return;
    }

    case 'swing': {
      if (t.enemy?.dead || (!t.enemy && w.gapTo(t.anchor) < 0)) return cut(w);
      const anchor = t.enemy ? t.enemy.pos : t.anchor;
      t.tip.copy(anchor);
      if (!input.tether) {
        p.vel.multiplyScalar(T.tether.swingRelease);
        return cut(w);
      }
      t.length = Math.max(t.enemy ? t.enemy.radius + 10 : 12, t.length - T.tether.swingReel * dt);
      a.subVectors(p.pos, anchor);
      const d = a.length();
      if (d > t.length) {
        a.divideScalar(d);
        const outward = p.vel.dot(a);
        if (outward > 0) {
          // Turn outward speed into sideways speed instead of losing it.
          const speed = p.vel.length();
          p.vel.addScaledVector(a, -outward);
          if (p.vel.lengthSq() > 1) p.vel.setLength(speed);
        }
        p.pos.addScaledVector(a, -(d - t.length) * approach(12, dt));
      }
      return;
    }
  }
}

function rip(w: World, e: Enemy, m: Module, away: Vector3) {
  const t = w.tether;
  e.modules = e.modules.filter((x) => x !== m);
  w.rips++;
  w.charge(T.drive.rip);
  const score = w.addScore(T.score.rip);
  w.giveShield(T.player.shieldOnRip);
  w.player.dashCd = 0;
  w.emit({ t: 'rip', pos: m.world.clone(), dir: away.clone(), kind: m.kind, score });
  const vel = b.copy(away).multiplyScalar(70).add(e.vel).clone();
  const o = m.kind === 'plate' || m.kind === 'emitter'
    ? w.addBody('plate', m.world, vel, 2.2, 40)
    : w.addBody(m.kind as Body['shape'], m.world, vel, 1.6, 20, m.kind as Body['weapon'], 1, m.spec);
  t.enemy = t.module = null;
  t.body = o;
  t.strain = 0;
  t.mode = 'reel';
  // Small ships are built around their gun and come apart with it; hulks lose a big bite of core.
  e.core -= KIND[e.type].light ? e.maxCore : KIND[e.type].rip;
  e.vel.addScaledVector(away, shove(e, 20, 6));
  if (e.core <= 0) w.killEnemy(e, true, 'rip');
}
