import { Matrix4, Quaternion, Vector3 } from 'three';
import { T } from '../tuning';
import type { Enemy, EnemyType, Module, ModuleKind } from './types';
import { fireFlak, fireRail, launchMine } from './weapons';
import { approach, type World } from './world';

const a = new Vector3();
const b = new Vector3();
const want = new Vector3();
const face = new Vector3();
const UP = new Vector3(0, 1, 0);
const ZERO = new Vector3();
const mat = new Matrix4();
const q = new Quaternion();

/** Ships are lists of parts, and the same list drives what you see, what shoots at you and what you can steal. Ships face -Z. */
const CHASSIS: Record<EnemyType, { radius: number; parts: () => [ModuleKind, number, number, number, number, number][] }> = {
  //            kind    x     y     z    radius armour
  raider: {
    radius: 6.5,
    parts: () => [['core', 0, 0, 1.2, 2.8, 0], ['flak', 0, -0.6, -4.4, 2.2, T.raider.gunArmor]],
  },
  hulk: {
    radius: 14,
    parts: () => [
      ['core', 0, 0, 1, 4.6, 0],
      ['rail', 0, 4.6, -5, 2.6, T.hulk.gunArmor],
      ['mine', 0, -5, 1, 2.6, T.hulk.gunArmor],
      ['plate', -8, 0, -1, 3.2, T.hulk.plateArmor],
      ['plate', 8, 0, -1, 3.2, T.hulk.plateArmor],
    ],
  },
};

export function spawnEnemy(w: World, type: EnemyType, pos: Vector3): Enemy {
  const c = CHASSIS[type];
  const modules: Module[] = c.parts().map(([kind, x, y, z, radius, armor]) => ({
    id: w.nextId++, kind, local: new Vector3(x, y, z), world: new Vector3(x, y, z).add(pos),
    radius, armor, maxArmor: armor, cracked: false, flash: 0,
  }));
  const core = type === 'raider' ? T.raider.core : T.hulk.core;
  const e: Enemy = {
    id: w.nextId++, type, pos: pos.clone(), vel: new Vector3(), quat: new Quaternion(), radius: c.radius,
    core, maxCore: core, modules, state: type === 'raider' ? 'circle' : 'hold', timer: w.rng.range(0.6, 2),
    goal: w.randomDir(new Vector3()).clone(), age: 0,
    railCd: w.rng.range(2, 3.5), railAim: 0, railDir: new Vector3(0, 0, -1), bursts: 1, mineCd: w.rng.range(4, 8), ramHitCd: 0, dead: false,
  };
  lookAlong(e.quat, a.subVectors(w.player.pos, pos), 1);
  w.enemies.push(e);
  w.emit({ t: 'spawn', pos: pos.clone(), enemy: type });
  return e;
}

function lookAlong(quat: Quaternion, d: Vector3, amount: number) {
  if (d.lengthSq() < 1e-6) return;
  mat.lookAt(ZERO, d, UP);
  quat.slerp(q.setFromRotationMatrix(mat), amount);
}

export const hasPart = (e: Enemy, kind: ModuleKind) => e.modules.find((m) => m.kind === kind);

export function updateEnemies(w: World, dt: number) {
  // Only a few raiders may attack at once; the rest circle. Pressure rises without becoming noise.
  let tokens = Math.min(7, 1 + Math.ceil(w.wave / 2));
  for (const e of w.enemies) if (e.state === 'approach' || e.state === 'windup') tokens--;

  for (const e of w.enemies) {
    if (e.dead) continue;
    e.age += dt;
    e.timer -= dt;
    a.subVectors(w.player.pos, e.pos);
    const dist = a.length();
    if (e.type === 'raider') tokens = raider(w, e, dist, tokens, dt);
    else hulk(w, e, dist, dt);

    // Steer around rocks and each other.
    for (const r of w.asteroids) {
      b.copy(e.pos).addScaledVector(e.vel, 0.5).sub(r.pos);
      const d = b.length(), safe = r.radius + e.radius + 9;
      if (d < safe) want.addScaledVector(b.divideScalar(d || 1), (safe - d) * 6);
      b.subVectors(e.pos, r.pos);
      const d2 = b.length(), min = r.radius + e.radius * 0.6;
      if (d2 < min) {
        b.divideScalar(d2 || 1);
        e.pos.copy(r.pos).addScaledVector(b, min);
        const into = -e.vel.dot(b);
        if (into > 0) e.vel.addScaledVector(b, into * 1.2);
        // Knocked, pulled or thrown into a rock hard enough to hurt.
        if (into > 75) w.hitModule(e, e.modules[0], into * 0.12, true, 'crash');
      }
    }
    for (const o of w.enemies) {
      if (o === e || o.dead) continue;
      b.subVectors(e.pos, o.pos);
      const d = b.length(), safe = e.radius + o.radius + 5;
      if (d < safe && d > 0) want.addScaledVector(b.divideScalar(d), (safe - d) * 4);
    }

    const cfg = T[e.type];
    e.vel.lerp(want, approach(cfg.accel, dt));
    e.pos.addScaledVector(e.vel, dt);
    lookAlong(e.quat, face, approach(cfg.turn, dt));
    for (const m of e.modules) {
      m.world.copy(m.local).applyQuaternion(e.quat).add(e.pos);
      m.flash = Math.max(0, m.flash - dt * 7);
    }
  }
}

function raider(w: World, e: Enemy, dist: number, tokens: number, dt: number): number {
  const cfg = T.raider, p = w.player;
  switch (e.state) {
    case 'circle':
      // Orbit at a distance, always moving, waiting for a turn.
      want.crossVectors(a, e.goal).normalize().multiplyScalar(cfg.speed * 0.75);
      want.addScaledVector(a, ((dist - 92) / dist) * 0.7);
      face.copy(want);
      if (e.timer <= 0 && tokens > 0 && !p.dead) { e.state = 'approach'; e.timer = 6; tokens--; w.randomDir(e.goal); }
      break;
    case 'approach':
      want.copy(p.pos).addScaledVector(p.vel, 0.4).addScaledVector(e.goal, 13).sub(e.pos).normalize().multiplyScalar(cfg.speed * 1.15);
      face.copy(want);
      if (dist < cfg.fireRange && !p.dead) {
        e.state = 'windup';
        e.timer = cfg.windup * (1 - 0.3 * w.threat);
        e.bursts = w.threat > 0.45 ? 2 : 1;
        const gun = hasPart(e, 'flak');
        if (gun) w.emit({ t: 'telegraph', pos: gun.world.clone(), kind: 'flak' });
      } else if (e.timer <= 0) { e.state = 'circle'; e.timer = 1; }
      break;
    case 'windup':
      want.copy(a).normalize().multiplyScalar(cfg.speed * 0.45);
      face.copy(a);
      if (e.timer <= 0) {
        const gun = hasPart(e, 'flak');
        if (gun && !p.dead) {
          // Early raiders lead badly; later ones hit anyone flying in a straight line. Changing direction always works.
          b.copy(p.pos).addScaledVector(p.vel, (dist / (cfg.pelletSpeed * (1 + 0.45 * w.threat))) * (0.55 + 0.4 * w.threat)).sub(gun.world).normalize();
          fireFlak(w, gun.world, b, e.vel, e.id);
        }
        if (--e.bursts > 0) { e.timer = 0.32; break; }
        e.state = 'break';
        e.timer = w.rng.range(1.3, 2.2) * (1 - 0.4 * w.threat);
        w.randomDir(e.goal).addScaledVector(a, 0.5 / dist).normalize();
      }
      break;
    default:
      want.copy(e.goal).multiplyScalar(cfg.speed * 1.2);
      if (dist > 190) want.addScaledVector(a, 0.4);
      face.copy(want);
      if (e.timer <= 0) { e.state = 'circle'; e.timer = w.rng.range(0.4, 2.2); w.randomDir(e.goal); }
  }
  // Jink: a slow weave that makes them feel alive without making them hard to hit.
  want.y += Math.sin(e.age * 2.3 + e.id) * 9 * Math.min(1, dt * 1e3);
  return tokens;
}

function hulk(w: World, e: Enemy, dist: number, dt: number) {
  const cfg = T.hulk, p = w.player;
  const rail = hasPart(e, 'rail'), mine = hasPart(e, 'mine');
  e.railCd -= dt;
  e.mineCd -= dt;
  e.ramHitCd -= dt;

  if (!rail && !mine) {
    // Disarmed. It has one weapon left: itself.
    e.state = 'ram';
    want.copy(a).normalize().multiplyScalar(cfg.speed * 2.3);
    face.copy(a);
    if (dist < e.radius * 0.75 + 2 && e.ramHitCd <= 0) {
      e.ramHitCd = 1.5;
      w.hurtPlayer(35, e.pos);
      p.vel.addScaledVector(b.copy(a).normalize(), 70);
    }
    return;
  }

  want.copy(a).divideScalar(dist || 1).multiplyScalar(Math.max(-1, Math.min(1, (dist - 130) / 40)) * cfg.speed);
  want.addScaledVector(b.crossVectors(a, UP).normalize(), cfg.speed * 0.5);
  face.copy(a);

  if (!rail) e.railAim = 0;
  else if (e.railAim > 0) {
    e.railAim += dt;
    // The sight line follows you, then locks. Move after it locks and it misses.
    if (e.railAim < cfg.aimTime - cfg.lockTime) e.railDir.lerp(b.subVectors(p.pos, rail.world).normalize(), approach(9, dt)).normalize();
    if (e.railAim >= cfg.aimTime) {
      fireRail(w, rail.world, e.railDir, e.id, 1);
      e.railAim = 0;
      e.railCd = cfg.railCooldown * w.rng.range(0.9, 1.3) * (1 - 0.35 * w.threat);
    }
  } else if (e.railCd <= 0 && dist < 330 && !p.dead && !w.blocked(rail.world, p.pos)) {
    e.railAim = 1e-3;
    e.railDir.subVectors(p.pos, rail.world).normalize();
    w.emit({ t: 'telegraph', pos: rail.world.clone(), kind: 'rail' });
  }

  if (mine && e.mineCd <= 0 && dist < 165 && !p.dead) {
    e.mineCd = cfg.mineCooldown * w.rng.range(0.9, 1.3);
    const t = T.mine.arm + 0.35;
    b.copy(p.pos).addScaledVector(p.vel, 0.7).sub(mine.world).divideScalar(t);
    if (b.length() > 170) b.setLength(170);
    launchMine(w, mine.world, b, e.id);
    w.emit({ t: 'telegraph', pos: mine.world.clone(), kind: 'mine' });
  }
}
