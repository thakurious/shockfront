import { Matrix4, Quaternion, Vector3 } from 'three';
import { T } from '../tuning';
import { pickOpenWeapon, rollWeaponSpec } from './arsenal';
import { Rng } from './rng';
import { ballsOf } from './space';
import type { Capital, Enemy, EnemyType, Module, ModuleKind, WeaponKind } from './types';
import { fireArc, fireFlak, fireKinetic, fireLance, fireMortar, fireRail, fireSwarm, launchMine } from './weapons';
import { approach, type World } from './world';

const a = new Vector3();
const b = new Vector3();
const want = new Vector3();
const face = new Vector3();
const UP = new Vector3(0, 1, 0);
const ZERO = new Vector3();
const mat = new Matrix4();
const q = new Quaternion();

/** What sets the sorts of ship apart in the rules. `rip` is the bite taken out of a ship when a part is torn off it; light ships are built round their gun and come apart with it. */
export const KIND: Record<EnemyType, { light: boolean; core: number; radius: number; score: number; rip: number; cost: number }> = {
  raider: { light: true, core: T.raider.core, radius: 6.5, score: T.score.raider, rip: 0, cost: 1 },
  interceptor: { light: true, core: 10, radius: 6.2, score: 150, rip: 0, cost: 1.5 },
  lancer: { light: true, core: 13, radius: 8, score: 180, rip: 0, cost: 2 },
  sapper: { light: true, core: 12, radius: 7, score: 160, rip: 0, cost: 2 },
  warden: { light: false, core: 46, radius: 10, score: 350, rip: 24, cost: 3 },
  gunship: { light: false, core: 42, radius: 9.5, score: 380, rip: 18, cost: 3.2 },
  hulk: { light: false, core: T.hulk.core, radius: 14, score: T.score.hulk, rip: T.hulk.ripCoreDamage, cost: 4 },
  capital: { light: false, core: 300, radius: 30, score: 2500, rip: 34, cost: 12 },
};

type Part = [kind: ModuleKind, x: number, y: number, z: number, radius: number, armour: number];
/** Ships are lists of parts, and the same list drives what you see, what shoots at you and what you can steal. Ships face -Z. */
const PARTS: Record<Exclude<EnemyType, 'capital'>, Part[]> = {
  raider: [['core', 0, 0, 1.2, 2.8, 0], ['flak', 0, -0.6, -4.4, 2.2, T.raider.gunArmor]],
  interceptor: [['core', 0, 0, 1.0, 2.6, 0], ['rotary', 0, -0.5, -4.6, 2.1, 4]],
  lancer: [['core', 0, 0, 3, 2.8, 0], ['rail', 0, -0.5, -5, 2.3, 5]],
  sapper: [['core', 0, 0, -1, 2.9, 0], ['mine', 0, 0.3, 4.4, 2.3, 4]],
  warden: [['core', 0, 0, 2.5, 3.6, 0], ['emitter', 0, 5.2, 0, 2.6, 9], ['flak', 0, -3.4, -4, 2.2, 8], ['plate', -5.4, 0, -1.5, 2.8, 11], ['plate', 5.4, 0, -1.5, 2.8, 11]],
  gunship: [['core', 0, 0, 1.5, 3.5, 0], ['swarm', -4.8, -0.2, -4.6, 2.4, 8], ['mortar', 4.8, -0.2, -4.6, 2.4, 8], ['plate', 0, 2.4, -0.5, 2.8, 10]],
  hulk: [
    ['core', 0, 0, 1, 4.6, 0],
    ['rail', 0, 4.6, -5, 2.6, T.hulk.gunArmor],
    ['mine', 0, -5, 1, 2.6, T.hulk.gunArmor],
    ['plate', -8, 0, -1, 3.2, T.hulk.plateArmor],
    ['plate', 8, 0, -1, 3.2, T.hulk.plateArmor],
  ],
};

const BIG = { flak: { range: 330, every: 4.4, warn: 0.5, shot: { pellets: 7, speed: 185, life: 1.8, spread: 0.055 } }, aim: 3.3, lock: 0.45, launch: 15 };
const FLEET = ['Widow of Ceres', 'Hard Mercy', 'The Last Creditor', 'Ashen Bride', 'Nine Hundred Souls', 'Iron Sabbath', 'Patient Knife', 'Black Harvest', 'Old Testament', 'Sorrow\'s Weight', 'Kindly Ones', 'No Second Dawn', 'Tithe Collector', 'Grave Courtesy'];

/** A great ship, decided by one number: what it is, how it fights, how long it is, and where its guns stand. */
export function commission(seed: number): Capital {
  const r = new Rng(seed), style = (['broadside', 'carrier', 'lance'] as const)[r.int(3)], cls = { broadside: 'warship', carrier: 'carrier', lance: r.next() < 0.6 ? 'warship' : 'hauler' }[style] as Capital['cls'];
  return { name: FLEET[r.int(FLEET.length)], style, cls, length: r.range(260, 340), girth: { warship: 0.095, carrier: 0.13, hauler: 0.105 }[cls as 'warship'] * r.range(0.95, 1.12) };
}
export function capitalParts(c: Capital): { part: Part; out: Vector3 }[] {
  const L = c.length, R = L * c.girth, y = R * 0.94, x = R * 1.02, out: { part: Part; out: Vector3 }[] = [];
  const put = (kind: ModuleKind, px: number, py: number, z: number, radius: number, armour: number, dir: [number, number, number]) => out.push({ part: [kind, px, py, z * L, radius, armour], out: new Vector3(...dir) });
  put('core', 0, y, 0.3, 7, 0, [0, 1, 0]);
  put('plate', -R * 0.5, y * 0.98, 0.3, 7, 26, [0, 1, 0]); put('plate', R * 0.5, y * 0.98, 0.3, 7, 26, [0, 1, 0]);
  const top = (z: number) => put('flak', 0, y, z, 5.5, 14, [0, 1, 0]), low = (z: number) => put('flak', 0, -y, z, 5.5, 14, [0, -1, 0]);
  if (c.style === 'broadside') { for (const z of [-0.3, -0.14, 0.05]) { top(z); low(z); } for (const s of [-1, 1]) for (const z of [-0.2, 0.12]) put('flak', s * x, 0, z, 5.5, 14, [s, 0, 0]); }
  else { top(-0.2); top(0.1); low(-0.2); low(0.12); }
  if (c.style === 'lance') put('rail', 0, R * 0.8, -0.46, 8, 34, [0, 0.4, -1]);
  if (c.style === 'carrier') for (const s of [-1, 1]) put('mine', s * x, 0, 0.3, 5.5, 16, [s, 0, 0]);
  return out;
}

export function spawnEnemy(w: World, type: EnemyType, pos: Vector3): Enemy {
  const k = KIND[type], look = Math.floor(w.rng.next() * 2 ** 31), capital = type === 'capital' ? commission(look) : null;
  const parts = capital ? capitalParts(capital) : PARTS[type as 'raider'].map((part) => ({ part, out: undefined }));
  const rGun = new Rng(look ^ 0x5c31e9);
  const modules: Module[] = parts.map(({ part: [baseKind, x, y, z, radius, armor], out }, i) => {
    const isWeapon = baseKind !== 'core' && baseKind !== 'plate' && baseKind !== 'emitter';
    let kind: ModuleKind = baseKind;
    let spec = undefined;
    // In Open Space, enemies roll stealable procedural guns from the 10-chassis modular arsenal!
    if (w.heavy && isWeapon) {
      if (type === 'raider' || type === 'interceptor' || type === 'gunship' || type === 'warden') {
        kind = pickOpenWeapon(type, rGun);
      } else if (type === 'lancer' && rGun.next() < 0.35) {
        kind = 'lance';
      } else if (type === 'capital' && baseKind === 'flak' && rGun.next() < 0.42) {
        kind = pickOpenWeapon('capital', rGun);
      }
      spec = rollWeaponSpec(kind as WeaponKind, (look + i * 7919) >>> 0, type === 'capital' || type === 'gunship');
    }
    return {
      id: w.nextId++, kind, local: new Vector3(x, y, z), world: new Vector3(x, y, z).add(pos),
      radius, armor, maxArmor: armor, cracked: false, flash: 0, spec, ...(out && { out, cd: 5 + ((i * 1.7) % BIG.flak.every) }),
    };
  });
  const e: Enemy = {
    id: w.nextId++, type, pos: pos.clone(), vel: new Vector3(), quat: new Quaternion(), radius: capital ? capital.length * capital.girth : k.radius,
    core: k.core, maxCore: k.core, modules, state: type === 'hulk' || type === 'warden' || type === 'gunship' || capital ? 'hold' : type === 'sapper' ? 'approach' : 'circle', timer: w.rng.range(0.6, 2),
    goal: w.randomDir(new Vector3()).clone(), age: 0,
    railCd: w.rng.range(2, 3.5), railAim: 0, railDir: new Vector3(0, 0, -1), aimTime: T.hulk.aimTime, lockTime: T.hulk.lockTime, bursts: 1, mineCd: w.rng.range(4, 8), ramHitCd: 0, dead: false, spin: new Vector3(),
    look, reach: capital ? capital.length * 0.56 : k.radius, guard: 0, capital, hull: capital ? ballsOf(capital).map(({ at, r }) => ({ at, r, world: at.clone().add(pos) })) : null,
  };
  if (type === 'lancer') { e.aimTime = 1.6; e.railCd = w.rng.range(3, 6); }
  if (capital) { e.aimTime = BIG.aim; e.lockTime = BIG.lock; e.railCd = 7; e.mineCd = 7; }
  lookAlong(e.quat, a.subVectors(w.player.pos, pos), 1);
  w.enemies.push(e);
  w.emit({ t: 'spawn', pos: pos.clone(), enemy: type });
  if (capital) w.emit({ t: 'capital', ship: capital, state: 'arrive', mended: 0 });
  return e;
}

function lookAlong(quat: Quaternion, d: Vector3, amount: number) {
  if (d.lengthSq() < 1e-6) return;
  mat.lookAt(ZERO, d, UP);
  quat.slerp(q.setFromRotationMatrix(mat), amount);
}

/** What each hull can really do, in open space. Slightly less agile than the player so skillful tracking always pays off. */
export const MASS: Record<EnemyType, { main: number; side: number; turn: number; twist: number; stiff: number; bank: number }> = {
  raider: { main: 46, side: 18, turn: 0.92, twist: 2.8, stiff: 6, bank: 0.065 },
  interceptor: { main: 58, side: 22, turn: 1.05, twist: 3.1, stiff: 6.4, bank: 0.075 },
  lancer: { main: 40, side: 24, turn: 0.85, twist: 2.5, stiff: 5.5, bank: 0.045 },
  sapper: { main: 54, side: 20, turn: 1.0, twist: 3.0, stiff: 6, bank: 0.065 },
  warden: { main: 16, side: 10, turn: 0.48, twist: 0.8, stiff: 2.5, bank: 0.03 },
  gunship: { main: 22, side: 12, turn: 0.56, twist: 1.2, stiff: 3.2, bank: 0.035 },
  capital: { main: 4, side: 2.5, turn: 0.06, twist: 0.04, stiff: 0.3, bank: 0 },
  hulk: { main: 9, side: 5, turn: 0.32, twist: 0.4, stiff: 1.8, bank: 0.03 },
};
const nose = new Vector3(), push = new Vector3(), axis = new Vector3(), over = new Vector3(), turnBy = new Quaternion();

/** Swing the mass round, then push it: engines give most of their force along the nose and only a little across it. */
function fly(e: Enemy, dt: number) {
  const m = MASS[e.type];
  nose.set(0, 0, -1).applyQuaternion(e.quat);
  push.subVectors(want, e.vel).multiplyScalar(2.4);
  const along = push.dot(nose), ahead = Math.max(-m.main * 0.4, Math.min(m.main, along));
  push.addScaledVector(nose, -along).clampLength(0, m.side);
  // Rolls into the turn it's making, then slowly rights itself.
  over.set(0, 1, 0).applyQuaternion(e.quat).multiplyScalar(0.7).addScaledVector(UP, 0.3).addScaledVector(push, m.bank).normalize();
  e.vel.addScaledVector(push, dt).addScaledVector(nose, ahead * dt);
  if (face.lengthSq() > 1e-6) {
    mat.lookAt(ZERO, face, over);
    q.setFromRotationMatrix(mat).multiply(turnBy.copy(e.quat).invert());
    if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    const half = Math.acos(Math.min(1, q.w)), s = Math.sin(half);
    axis.set(q.x, q.y, q.z).multiplyScalar(s > 1e-4 ? (2 * half) / s : 2);
    // A spring that isn't allowed to pull harder than the thrusters can.
    axis.multiplyScalar(m.stiff).addScaledVector(e.spin, -2 * Math.sqrt(m.stiff) * 0.9).clampLength(0, m.twist);
    e.spin.addScaledVector(axis, dt).clampLength(0, m.turn);
  }
  const rate = e.spin.length();
  if (rate > 1e-5) e.quat.premultiply(turnBy.setFromAxisAngle(axis.copy(e.spin).divideScalar(rate), rate * dt)).normalize();
}

export const hasPart = (e: Enemy, kind: ModuleKind) => e.modules.find((m) => m.kind === kind);
const firstWeapon = (e: Enemy) => e.modules.find((m) => m.kind !== 'core' && m.kind !== 'plate' && m.kind !== 'emitter');
const fireEnemyWeapon = (w: World, e: Enemy, gun: Module, d: Vector3) => {
  switch (gun.kind) {
    case 'rotary':
    case 'repeater':
    case 'harpoon':
      fireKinetic(w, gun.world, d, e.vel, e.id, gun.kind, 1, gun.spec);
      break;
    case 'swarm':
      fireSwarm(w, gun.world, d, e.vel, e.id, 1, gun.spec);
      break;
    case 'mortar':
      fireMortar(w, gun.world, d, e.vel, e.id, 1, gun.spec);
      break;
    case 'lance':
      fireLance(w, gun.world, d, e.id, 0.85, gun.spec);
      break;
    case 'arc':
      fireArc(w, gun.world, d, e.id, 0.85, gun.spec);
      break;
    case 'mine':
      launchMine(w, gun.world, d.clone().multiplyScalar(110), e.id);
      break;
    default:
      fireFlak(w, gun.world, d, e.vel, e.id);
      break;
  }
};

export function updateEnemies(w: World, dt: number) {
  // Only a few raiders may attack at once; the rest circle. Pressure rises without becoming noise.
  let tokens = Math.min(7, 1 + Math.ceil((w.sector + w.group * 0.5) / 2));
  for (const e of w.enemies) if (e.state === 'approach' || e.state === 'windup') tokens--;

  const wardens = w.enemies.filter((e) => e.type === 'warden' && !e.dead && hasPart(e, 'emitter'));
  for (const e of w.enemies) {
    if (e.dead) continue;
    e.age += dt;
    // Tick elemental status effects from procedural payloads.
    if (e.burn && e.burn > 0) {
      e.burn = Math.max(0, e.burn - dt);
      e.core -= 3.2 * dt;
      if (e.core <= 0) { w.killEnemy(e, true, 'burn'); continue; }
    }
    if (e.chill && e.chill > 0) e.chill = Math.max(0, e.chill - dt);
    if (e.emp && e.emp > 0) { e.emp = Math.max(0, e.emp - dt); e.railCd = Math.max(e.railCd, 0.5); }
    e.timer -= dt;
    a.subVectors(w.player.pos, e.pos);
    const dist = a.length();
    switch (e.type) {
      case 'raider': tokens = raider(w, e, dist, tokens, dt); break;
      case 'interceptor': tokens = raider(w, e, dist, tokens, dt, 1.15); break;
      case 'lancer': lancer(w, e, dist, dt); break;
      case 'sapper': sapper(w, e, dist, dt); break;
      case 'warden': warden(w, e, dist, dt); break;
      case 'gunship': gunship(w, e, dist, dt); break;
      case 'capital': capital(w, e, dist, dt); break;
      default: hulk(w, e, dist, dt);
    }
    if (e.chill && e.chill > 0) want.multiplyScalar(0.62);
    e.guard = e.type === 'warden' || e.hull ? 0 : wardens.find((g) => !g.dead && g.pos.distanceToSquared(e.pos) < COVER ** 2)?.id ?? 0;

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
      if (o.hull) {
        for (const h of o.hull) {
          b.copy(e.pos).addScaledVector(e.vel, 0.7).sub(h.world);
          const d = b.length(), safe = h.r + e.radius + 14;
          if (d < safe) want.addScaledVector(b.divideScalar(d || 1), (safe - d) * 5);
          b.subVectors(e.pos, h.world);
          const d2 = b.length(), min = h.r + e.radius * 0.6;
          if (d2 < min) { e.pos.copy(h.world).addScaledVector(b.divideScalar(d2 || 1), min); const into = -e.vel.dot(b); if (into > 0) e.vel.addScaledVector(b, into * 1.2); }
        }
        continue;
      }
      if (e.hull) continue;
      b.subVectors(e.pos, o.pos);
      const d = b.length(), safe = e.radius + o.radius + 5;
      if (d < safe && d > 0) want.addScaledVector(b.divideScalar(d), (safe - d) * 4);
    }

    // Everyone runs from the front. Hulks don't always make it.
    const gap = w.gapTo(e.pos);
    if (gap < T.front.fear) want.addScaledVector(w.away(e.pos, b), (T.front.fear - gap) * (KIND[e.type].light ? 1.2 : 0.25));
    if (gap < 0) { e.dead = true; w.emit({ t: 'burnt', pos: e.pos.clone(), enemy: e.type, id: e.id }); continue; }

    const cfg = KIND[e.type].light ? T.raider : T.hulk;
    if (w.heavy) fly(e, dt);
    else { e.vel.lerp(want, approach(cfg.accel, dt)); lookAlong(e.quat, face, approach(cfg.turn, dt)); }
    e.pos.addScaledVector(e.vel, dt);
    for (const m of e.modules) {
      m.world.copy(m.local).applyQuaternion(e.quat).add(e.pos);
      m.flash = Math.max(0, m.flash - dt * 7);
    }
    if (e.hull) for (const h of e.hull) h.world.copy(h.at).applyQuaternion(e.quat).add(e.pos);
  }
}

function raider(w: World, e: Enemy, dist: number, tokens: number, dt: number, pace = 1): number {
  const cfg = T.raider, p = w.player, open = w.heavy;
  const orbitDist = open ? 155 : 92, fireAt = open ? 125 : cfg.fireRange, orbitSpeed = (open ? cfg.speed * 0.62 : cfg.speed * 0.75) * pace;
  switch (e.state) {
    case 'circle':
      // Stage at readable range so angular velocity stays well below your turn rate until it commits to an attack pass.
      want.crossVectors(a, e.goal).normalize().multiplyScalar(orbitSpeed);
      want.addScaledVector(a, ((dist - orbitDist) / Math.max(dist, 1)) * 0.75);
      face.copy(open && dist < 240 ? a : want);
      if (e.timer <= 0 && tokens > 0 && !p.dead) { e.state = 'approach'; e.timer = 6.5; tokens--; w.randomDir(e.goal); }
      break;
    case 'approach':
      // Clean readable attack run toward a point offset from you.
      want.copy(p.pos).addScaledVector(p.vel, 0.35).addScaledVector(e.goal, open ? 22 : 13).sub(e.pos).normalize().multiplyScalar(cfg.speed * (open ? 0.98 : 1.15) * pace);
      face.copy(want);
      if (dist < fireAt && !p.dead) {
        e.state = 'windup';
        e.timer = (open ? 0.58 : cfg.windup) * (1 - 0.25 * w.threat);
        e.bursts = w.threat > 0.45 ? 2 : 1;
        const gun = firstWeapon(e);
        if (gun) w.emit({ t: 'telegraph', pos: gun.world.clone(), kind: 'flak' });
      } else if (e.timer <= 0) { e.state = 'circle'; e.timer = 1.2; }
      break;
    case 'windup':
      // Commits to its firing run: golden counter-fire and module-cracking window!
      want.copy(a).normalize().multiplyScalar(cfg.speed * 0.36 * pace);
      face.copy(a);
      if (e.timer <= 0) {
        const gun = firstWeapon(e);
        if (gun && !p.dead) {
          b.copy(p.pos).addScaledVector(p.vel, (dist / (cfg.pelletSpeed * (1 + 0.45 * w.threat))) * (0.55 + 0.4 * w.threat)).sub(gun.world).normalize();
          fireEnemyWeapon(w, e, gun, b);
        }
        if (--e.bursts > 0) { e.timer = 0.36; break; }
        e.state = 'break';
        // Wide banking overshoot that exposes its silhouette cleanly before looping back.
        e.timer = w.rng.range(open ? 2.1 : 1.3, open ? 3.1 : 2.2) * (1 - 0.3 * w.threat);
        w.randomDir(e.goal).addScaledVector(a, (open ? -0.45 : 0.5) / Math.max(dist, 1)).normalize();
      }
      break;
    default:
      want.copy(e.goal).multiplyScalar(cfg.speed * (open ? 0.96 : 1.2) * pace);
      if (dist > (open ? 260 : 190)) want.addScaledVector(a, 0.35);
      face.copy(want);
      if (e.timer <= 0) { e.state = 'circle'; e.timer = w.rng.range(0.6, 2.2); w.randomDir(e.goal); }
  }
  // Gentle weave: feels alive without ruining precision shots at its gun module.
  want.y += Math.sin(e.age * 1.9 + e.id) * (open ? 3.5 : 9) * Math.min(1, dt * 1e3);
  return tokens;
}

/** Heavy dual-weapon assault gunship: holds mid-range and alternates both rip-able outrigger guns! */
function gunship(w: World, e: Enemy, dist: number, dt: number) {
  const p = w.player;
  const guns = e.modules.filter((m) => m.kind !== 'core' && m.kind !== 'plate' && m.kind !== 'emitter');
  e.railCd -= dt;
  want.copy(a).divideScalar(dist || 1).multiplyScalar(Math.max(-1, Math.min(1, (dist - 155) / 45)) * 34);
  want.addScaledVector(b.crossVectors(a, UP).normalize(), 18);
  face.copy(a);
  if (!guns.length || p.dead) return;
  if (e.state === 'windup') {
    if (e.timer > 0) return;
    const gun = guns[e.bursts % guns.length];
    b.copy(p.pos).addScaledVector(p.vel, (dist / 210) * 0.65).sub(gun.world).normalize();
    fireEnemyWeapon(w, e, gun, b);
    e.bursts++;
    e.state = 'hold';
    e.railCd = w.rng.range(1.9, 3.1) * (1 - 0.25 * w.threat);
  } else if (e.railCd <= 0 && dist < 240 && !w.blocked(e.pos, p.pos)) {
    e.state = 'windup'; e.timer = 0.55;
    w.emit({ t: 'telegraph', pos: guns[e.bursts % guns.length].world.clone(), kind: 'flak' });
  }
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
      w.hurtPlayer(35, e.pos, 'ram');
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

/** How far a warden's cover reaches. */
export const COVER = 190;

/** Take aim down a long gun, follow, lock, fire. True on the step it fires. */
function snipe(w: World, e: Enemy, gun: Module, dt: number, power: number, follow: number): boolean {
  e.railAim += dt;
  // It aims where you'll be when it fires if nothing changes, and gets better at it. Hold your course and it hits; turn after the lock and it doesn't.
  const ahead = e.lockTime + 1 / follow, lead = ahead * Math.min(1, 0.55 + w.threat);
  if (e.railAim < e.aimTime - e.lockTime) e.railDir.lerp(b.copy(w.player.pos).addScaledVector(w.player.vel, lead).addScaledVector(e.vel, -ahead).sub(gun.world).normalize(), approach(follow, dt)).normalize();
  if (e.railAim < e.aimTime) return false;
  fireRail(w, gun.world, e.railDir, e.id, power);
  e.railAim = 0;
  return true;
}
const take = (w: World, e: Enemy, gun: Module) => { e.railAim = 1e-3; e.railDir.subVectors(w.player.pos, gun.world).normalize(); w.emit({ t: 'telegraph', pos: gun.world.clone(), kind: 'rail' }); };

/** Lancer: finds a perch, shoots once, and repositions. Slower than your full burn so chasing it down actually works. */
function lancer(w: World, e: Enemy, dist: number, dt: number) {
  const p = w.player, gun = hasPart(e, 'rail') ?? firstWeapon(e);
  e.railCd -= dt;
  want.copy(a).divideScalar(dist || 1).multiplyScalar(Math.max(-1, Math.min(1, (dist - 285) / 60)) * 56);
  want.addScaledVector(b.crossVectors(a, e.goal).normalize(), e.railAim > 0 ? 5 : 20);
  face.copy(e.railAim > 0 || dist < 480 ? a : want);
  if (e.state === 'break') {
    want.copy(e.goal).multiplyScalar(68); face.copy(want);
    if (e.timer <= 0) { e.state = 'circle'; w.randomDir(e.goal); }
    return;
  }
  const slip = () => { e.state = 'break'; e.railAim = 0; e.timer = w.rng.range(1.8, 3); b.copy(a).divideScalar(-dist || 1); w.randomDir(e.goal).addScaledVector(b, dist < 200 ? 1.6 : 0.1).normalize(); };
  if (!gun) return;
  if (e.railAim > 0) {
    if (gun.kind === 'rail') {
      if (snipe(w, e, gun, dt, 0.7, 8)) { e.railCd = w.rng.range(4.2, 6.5) * (1 - 0.3 * w.threat); slip(); }
    } else if ((e.railAim += dt) >= e.aimTime * 0.8) {
      fireEnemyWeapon(w, e, gun, e.railDir);
      e.railAim = 0; e.railCd = w.rng.range(3.2, 5.2) * (1 - 0.3 * w.threat); slip();
    } else if (e.railAim < e.aimTime * 0.55) {
      e.railDir.lerp(b.subVectors(p.pos, gun.world).normalize(), approach(7, dt)).normalize();
    }
  } else if (dist < 140) slip();
  else if (e.railCd <= 0 && dist < 560 && !p.dead) { if (w.blocked(gun.world, p.pos)) { if (e.railCd < -2.5) slip(); } else take(w, e, gun); }
}

/** Sapper: gets out in front of wherever you're going and leaves a grav mine there. */
function sapper(w: World, e: Enemy, dist: number, dt: number) {
  const p = w.player, rack = hasPart(e, 'mine'), speed = p.vel.length();
  e.mineCd -= dt;
  if (e.state === 'break') {
    want.copy(e.goal).multiplyScalar(64); face.copy(want);
    if (e.timer <= 0) { e.state = 'approach'; w.randomDir(e.goal); }
    return;
  }
  // The point it wants is on your path, a couple of seconds ahead, off to one side.
  b.copy(speed > 12 ? p.vel : w.fwd).normalize().multiplyScalar(140 + speed * 0.7).add(p.pos).addScaledVector(e.goal, 45).sub(e.pos);
  const off = b.length();
  want.copy(b).divideScalar(off || 1).multiplyScalar(Math.min(66, 28 + off)).addScaledVector(p.vel, 0.4);
  if (dist < 60) want.addScaledVector(a, -0.8);
  face.copy(want);
  if (rack && e.mineCd <= 0 && off < 85 && !p.dead && w.mines.length < 7) {
    const t = T.mine.arm + 0.3, n = 1 + Number(w.threat > 0.35);
    for (let i = 0; i < n; i++) {
      b.copy(p.pos).addScaledVector(p.vel, t + 0.6 + i * 0.7).addScaledVector(w.randomDir(face), 8 + i * 16).sub(rack.world).divideScalar(t);
      launchMine(w, rack.world, b.clampLength(0, 190), e.id);
    }
    face.copy(want);
    w.emit({ t: 'telegraph', pos: rack.world.clone(), kind: 'mine' });
    e.mineCd = w.rng.range(5, 7.5) * (1 - 0.3 * w.threat);
    e.state = 'break'; e.timer = w.rng.range(1.6, 2.8);
    w.randomDir(e.goal).addScaledVector(a, -0.6 / (dist || 1)).normalize();
  }
}

/** Warden: hangs back beside the others and takes the sting out of every hit on them. Tear the emitter off it and that stops. */
function warden(w: World, e: Enemy, dist: number, dt: number) {
  const p = w.player, gun = hasPart(e, 'flak'), cover = hasPart(e, 'emitter');
  e.railCd -= dt;
  let mate: Enemy | null = null, best = Infinity;
  if (cover) for (const o of w.enemies) { if (o === e || o.dead || o.type === 'warden' || o.hull) continue; const d = o.pos.distanceToSquared(e.pos) * (KIND[o.type].light ? 1 : 0.3); if (d < best) { best = d; mate = o; } }
  if (mate) { want.copy(mate.pos).addScaledVector(a, -46 / (dist || 1)).sub(e.pos).multiplyScalar(0.6).clampLength(0, 34); if (dist < 150) want.addScaledVector(a, -20 / (dist || 1)); }
  else want.copy(a).divideScalar(dist || 1).multiplyScalar(Math.max(-1, Math.min(1, (dist - 70) / 30)) * 30);
  face.copy(a);
  if (!gun || p.dead) return;
  if (e.state === 'windup') {
    if (e.timer > 0) return;
    fireFlak(w, gun.world, b.copy(p.pos).addScaledVector(p.vel, dist / 150 * 0.7).sub(gun.world).normalize(), e.vel, e.id, 1, { pellets: 9, speed: 150, life: 1.1, spread: 0.09 });
    e.state = 'hold'; e.railCd = w.rng.range(2.6, 4);
  } else if (e.railCd <= 0 && dist < 130) { e.state = 'windup'; e.timer = 0.5; w.emit({ t: 'telegraph', pos: gun.world.clone(), kind: 'flak' }); }
}

/** A capital ship doesn't chase you. It's a place that shoots: turn its guns away from you, get in close, take it apart. */
function capital(w: World, e: Enemy, dist: number, dt: number) {
  const p = w.player, c = e.capital!, R = e.radius;
  // It drops out of its burn over the first few seconds, still shedding speed.
  if (e.age < ARRIVE.time) { const k = 1 - e.age / ARRIVE.time; e.vel.copy(e.goal).multiplyScalar((3 * ARRIVE.far / ARRIVE.time) * k * k); want.copy(e.vel); face.copy(e.goal); e.spin.set(0, 0, 0); return; }
  const stand = { broadside: 190, carrier: 430, lance: 470 }[c.style];
  want.copy(a).divideScalar(dist || 1).multiplyScalar(Math.max(-1, Math.min(1, (dist - stand) / 80)) * 14);
  nose.set(0, 0, -1).applyQuaternion(e.quat);
  if (c.style === 'lance') face.copy(a);
  else { // Side on, whichever side is quicker.
    face.copy(nose).addScaledVector(a, -nose.dot(a) / (dist * dist || 1)); if (face.lengthSq() < 0.02) face.set(1, 0, 0); want.addScaledVector(nose, 7);
  }
  if (p.dead) { e.railAim = 0; return; }

  for (const m of e.modules) {
    if (m.kind === 'core' || m.kind === 'plate' || m.kind === 'emitter' || m.kind === 'rail' || m.kind === 'mine' || m.cd === undefined) continue;
    const was = m.cd;
    b.subVectors(p.pos, m.world);
    const d = b.length(), sees = d < BIG.flak.range && face2.copy(m.out!).applyQuaternion(e.quat).dot(b) > d * -0.05;
    // Out of its arc a gun stays loaded, just short of giving itself away.
    m.cd = sees || was < BIG.flak.warn ? was - dt : Math.max(BIG.flak.warn + 0.05 + (m.id % 5) * 0.35, was - dt);
    if (was >= BIG.flak.warn && m.cd < BIG.flak.warn) w.emit({ t: 'telegraph', pos: m.world.clone(), kind: 'flak' });
    if (m.cd > 0) continue;
    m.cd = BIG.flak.every * w.rng.range(0.85, 1.25) * (1 - 0.3 * w.threat);
    if (!sees || w.blocked(m.world, p.pos)) continue;
    b.addScaledVector(p.vel, (d / BIG.flak.shot.speed) * (0.6 + 0.3 * w.threat)).normalize();
    if (m.kind === 'flak') fireFlak(w, face2.copy(m.world).addScaledVector(b, 7), b, e.vel, e.id, 1, BIG.flak.shot);
    else fireEnemyWeapon(w, e, m, b);
  }

  const rail = hasPart(e, 'rail'), bays = e.modules.filter((m) => m.kind === 'mine');
  e.railCd -= dt; e.mineCd -= dt;
  if (!rail) e.railAim = 0;
  else if (e.railAim > 0) { if (snipe(w, e, rail, dt, 2.2, 2.6)) e.railCd = w.rng.range(6.5, 9); }
  else if (e.railCd <= 0 && dist < 900 && nose.dot(a) > dist * 0.8) take(w, e, rail);
  if (c.style === 'carrier' && e.mineCd <= 0) {
    // Lose the bay guns and it still launches, only slower.
    e.mineCd = BIG.launch * (bays.length ? 1 : 1.7);
    if (w.enemies.reduce((n, o) => n + Number(o.type === 'raider' && !o.dead), 0) < 6) for (const s of [-1, 1]) {
      b.set(s * (R + 12), 0, 0).applyQuaternion(e.quat);
      const o = spawnEnemy(w, 'raider', b.clone().add(e.pos));
      o.vel.copy(b).setLength(46).add(e.vel); o.timer = 1.6;
    }
  }
}
/** Out of a burn: how far back it starts, and how long it takes to stop. */
export const ARRIVE = { far: 2400, time: 4.5 };
const face2 = new Vector3();
