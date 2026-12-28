import { Euler, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { OpenBot } from '../src/sim/openBot';
import { agility, HELM } from '../src/sim/helm';
import { O, OpenWorld } from '../src/sim/openWorld';
import { ROCK_SHAPES, shapeOf } from '../src/sim/rockShape';
import { distToHulk, hillClearance, KM, SHIP_CLASSES, Space, type HullClass } from '../src/sim/space';
import { hunter } from '../src/forge/hunters';
import { vessel, type HullSpec } from '../src/forge/vessel';
import { ALL_WEAPONS, MAKER_PROFILES, makerFromSeed, resolveStats, rollWeaponSpec } from '../src/sim/arsenal';
import { ARRIVE, capitalParts, commission, KIND, MASS, spawnEnemy } from '../src/sim/enemies';
import { ballsOf } from '../src/sim/space';
import type { EnemyType, Input } from '../src/sim/types';

const idle: Input = { dYaw: 0, dPitch: 0, forward: 0, strafe: 0, drift: false, dash: false, tether: false, fire: [false, false, false, false] };
const DT = 1 / 60;
const quiet = (seed: number) => { const w = new OpenWorld(seed); Object.assign(w, { hunt: 1e9 }); return w; };

describe('a space made from one number', () => {
  it('comes out the same for the same seed, whichever way you arrive', () => {
    const a = new Space(42), b = new Space(42), home = new Vector3(), far = new Vector3(700 * KM, -300 * KM, -900 * KM);
    b.sitesNear(far, O.see);
    const show = (s: Space, p: Vector3) => s.sitesNear(p, O.see).map((x) => `${x.id} ${x.name} ${x.pos.toArray().join()} ${x.rocks.length} ${x.hulks.length}`).sort();
    expect(show(a, home)).toEqual(show(b, home));
    a.sitesNear(home, O.see);
    expect(show(a, far)).toEqual(show(b, far));
    expect(show(new Space(43), home)).not.toEqual(show(a, home));
  });
  it('starts with varied seeded sites and opening biomes ahead of you on every run', () => {
    const startKinds = new Set<string>(), startRegions = new Set<string>();
    for (let seed = 1; seed < 30; seed++) {
      const s = new Space(seed);
      const near = s.sitesNear(new Vector3(), O.see), first = near.find((x) => x.id === '0,0,-1'), second = near.find((x) => x.id === '0,0,-2');
      expect(first).toBeDefined(); expect(first!.pos.z).toBeLessThan(0);
      expect(second).toBeDefined();
      startKinds.add(first!.kind);
      startRegions.add(s.regionsNear(new Vector3(), 1)[0].kind);
    }
    expect(startKinds.size).toBeGreaterThanOrEqual(3);
    expect(startRegions.size).toBeGreaterThanOrEqual(4);
  });
  it('gives same-type biomes distinct continuous genomes and seeds comets, beacons, and Lagrange Trojans', () => {
    const s = new Space(42);
    const sameType = new Map<string, string[]>();
    for (let z = 0; z >= -18; z--) {
      const reg = s.regionsNear(new Vector3(0, 0, z * 900 * KM), 1)[0];
      const sig = `${reg.genome.gas.map((x) => x.toFixed(3)).join(',')}:${reg.genome.veil.toFixed(3)}`;
      const arr = sameType.get(reg.kind) ?? [];
      if (!arr.includes(sig)) arr.push(sig);
      sameType.set(reg.kind, arr);
    }
    expect([...sameType.values()].some((arr) => arr.length >= 2)).toBe(true);
    expect(s.systemComets.length).toBeGreaterThanOrEqual(3);
    expect(s.systemBeacons.length).toBeGreaterThanOrEqual(2);
    expect(s.trojanSites.length).toBeGreaterThanOrEqual(2);
    // Cryo-methane ice regions cool weapons significantly faster than baseline.
    const w = quiet(42);
    let icePos: Vector3 | null = null;
    for (let z = 0; z >= -24 && !icePos; z--) {
      const p = new Vector3(0, 0, z * 900 * KM);
      if (w.space.regionsNear(p, 1)[0].kind === 'ice') icePos = p;
    }
    if (icePos) {
      w.regions = w.space.regionsNear(icePos);
      expect(w.regionCooling).toBeGreaterThan(1.5);
    }
  });
  it('never puts rocks inside hulls', () => {
    for (let seed = 1; seed < 12; seed++) for (const s of new Space(seed).sitesNear(new Vector3(), O.see)) for (const h of s.hulks) for (const r of s.rocks) expect(distToHulk(r.pos, h)).toBeGreaterThan(r.radius);
  });
  it('has rock shapes that stay near their stated size', () => {
    const d = new Vector3();
    for (let k = 0; k < ROCK_SHAPES; k++) for (let i = 0; i < 400; i++) { const r = shapeOf(k)(d.randomDirection()); expect(r).toBeGreaterThan(0.2); expect(r).toBeLessThan(1.35); }
  });
  it('builds a vast, unique astrophysical star system obeying Hill spheres, Roche rings, and coplanar equatorial moons', () => {
    const vistas = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const s = new Space(seed);
      const majors = s.systemWorlds.filter((p) => p.kind === 'giant');
      const moons = s.systemWorlds.filter((p) => p.kind === 'moon');
      expect(majors.length).toBeGreaterThanOrEqual(5);
      // Opening vista must vary across seeds (no identical hardcoded planet!).
      vistas.add(`${majors[0].archetype}:${Math.round(majors[0].pos.x / KM)}:${Math.round(majors[0].pos.y / KM)}`);
      // Inner scorched zone (zone 1) must NEVER hold volatile icy rings.
      for (const m of majors) if (m.zone === 1) expect(m.ring).toBe(false);
      // Strict Hill-sphere separation between EVERY pair of major planets across the entire vast system!
      for (let i = 0; i < majors.length; i++) {
        for (let j = i + 1; j < majors.length; j++) {
          expect(majors[i].pos.distanceTo(majors[j].pos)).toBeGreaterThanOrEqual(hillClearance(majors[i].radius, majors[j].radius) - 1);
        }
      }
      // Every moon must orbit outside parent rings (> 3.4*R if ringed) and strictly coplanar with its parent's axial tilt!
      for (const moon of moons) {
        const parent = majors.find((m) => m.seed === moon.parentSeed)!;
        expect(parent).toBeDefined();
        const rel = moon.pos.clone().sub(parent.pos);
        const dist = rel.length();
        expect(dist).toBeGreaterThan(parent.radius * (parent.ring ? 3.4 : 2.5));
        const tiltUp = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().setFromEuler(new Euler(...parent.tilt)));
        expect(Math.abs(rel.dot(tiltUp)) / dist).toBeLessThan(0.12);
      }
    }
    expect(vistas.size).toBeGreaterThan(22);
  });
});

describe('the shipwright', () => {
  const spec = (seed: number, cls: HullClass, wreck = 0): HullSpec => ({ seed, cls, length: 600, girth: cls === 'station' ? 0.47 : 0.11, from: 0, to: 1, wreck });
  it('builds the same ship from the same number and a different one from the next', () => {
    for (const cls of [...SHIP_CLASSES, 'station'] as HullClass[]) {
      const a = vessel(spec(5, cls)).cast, b = vessel(spec(5, cls)).cast, c = vessel(spec(6, cls)).cast;
      expect(b.position).toEqual(a.position);
      expect(c.position.length === a.position.length && c.position.every((x, i) => x === a.position[i])).toBe(false);
      expect(a.position.length).toBeGreaterThan(9000);
      expect(a.position.every(Number.isFinite)).toBe(true);
    }
  });
  it('keeps to the shape you collide with', () => {
    for (const cls of SHIP_CLASSES) for (let seed = 1; seed < 6; seed++) {
      const p = vessel(spec(seed, cls)).cast.position, R = 110;
      let over = 0, z = 0;
      for (let i = 0; i < p.length; i += 3) { if (Math.hypot(p[i], p[i + 1]) > R * 1.4) over++; z = Math.max(z, Math.abs(p[i + 2])); }
      // Masts and towers may stick out; the hull may not.
      expect(over / (p.length / 3)).toBeLessThan(0.14);
      expect(z).toBeLessThan(640);
    }
  });
  it('leaves a clear way through every canyon', () => {
    let seen = 0;
    const d = new Vector3();
    for (let seed = 1; seed < 40 && seen < 6; seed++) for (const s of new Space(seed).sitesNear(new Vector3(0, 0, -800 * KM), O.see * 3)) if (s.kind === 'canyon' && seen++ < 6) {
      for (const p of s.path.slice(1, -1)) for (const r of s.rocks) if (r.radius > 60) { d.subVectors(p, r.pos).applyQuaternion(r.quat.clone().invert()); const far = d.length(); expect(far).toBeGreaterThan(shapeOf(r.variant)(d.normalize()) * r.radius); }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe('flying through it', () => {
  it('moves the neighbourhood, not you, and nothing notices', () => {
    const w = quiet(5), p = w.player, at = new Vector3();
    p.vel.set(0, 0, -90);
    const site = w.sites[0], before = site.pos.clone();
    let shifts = 0, last = w.abs(p.pos, new Vector3()).clone();
    for (let i = 0; i < 60 * 60; i++) {
      p.vel.set(0, 0, -90); p.shield = 100;
      w.step({ ...idle, forward: 1 }, DT);
      shifts += w.events.filter((e) => e.t === 'shift').length; w.events = [];
      w.abs(p.pos, at);
      expect(at.distanceTo(last)).toBeLessThan(4);
      last.copy(at);
    }
    expect(shifts).toBeGreaterThan(0);
    expect(p.pos.length()).toBeLessThan(2500);
    expect(site.pos.equals(before)).toBe(true);
  });
  it('gives the ship weight: the aim moves at once, the hull takes time to start turning and time to stop', () => {
    const w = quiet(5), nose = w.fwd.clone();
    w.player.vel.set(0, 0, -HELM.speed.full * 0.5); w.helm.throttle = 0.5;
    w.step({ ...idle, dPitch: HELM.throw }, DT);
    expect(w.aim.angleTo(nose)).toBeGreaterThan(HELM.lead.y * 0.9);
    expect(w.fwd.angleTo(nose)).toBeLessThan(0.01);
    let top = 0;
    for (let i = 0; i < 60; i++) { const was = w.helm.rate.x; w.step(idle, DT); expect(Math.abs(w.helm.rate.x - was) / DT).toBeLessThanOrEqual(HELM.torque.pitch * HELM.torque.stop + 1e-6); top = Math.max(top, w.helm.rate.x); if (i === 3) expect(top).toBeLessThan(HELM.rate.pitch * 0.35); }
    expect(top).toBeGreaterThan(HELM.rate.pitch * 0.85);
    expect(top).toBeLessThanOrEqual(HELM.rate.pitch * 1.001);
    w.step({ ...idle, dPitch: -HELM.throw }, DT);
    for (let i = 0; i < 90; i++) w.step(idle, DT);
    expect(w.helm.rate.length()).toBeLessThan(0.01);
  });
  it('rolls quickly, pitches cleanly and has real yaw authority, best around half speed', () => {
    const { rate } = HELM;
    expect(rate.roll).toBeGreaterThan(rate.pitch * 1.5);
    expect(rate.pitch).toBeGreaterThan(rate.yaw * 1.2);
    expect(rate.yaw).toBeGreaterThanOrEqual(0.9);
    expect(agility(HELM.speed.full * 0.5)).toBe(1);
    for (const k of [0, 0.1, 1.0, 1.6]) expect(agility(HELM.speed.full * k)).toBeLessThan(0.95);
    // There's no up to run into: a full loop is possible.
    const w = quiet(5); let over = false;
    w.step({ ...idle, dPitch: HELM.throw }, DT);
    for (let i = 0; i < 60 * 9; i++) { w.step(idle, DT); if (w.up.y < -0.9) over = true; }
    expect(over).toBe(true);
  });
  it('relative mouse mode settles smoothly to zero with no involuntary roll', () => {
    const w = quiet(5);
    w.controlMode = { relative: true, autoRoll: false };
    w.step({ ...idle, dYaw: -HELM.throw * 0.8 }, DT);
    for (let i = 0; i < 90; i++) w.step(idle, DT);
    // Stick glides cleanly back to zero and roll stayed dead flat.
    expect(Math.hypot(w.helm.stick.x, w.helm.stick.y)).toBeLessThan(0.02);
    expect(Math.abs(w.helm.rate.z)).toBeLessThan(0.01);
  });
  it('dogfight metrics stay in the trackable sweet spot (no angular-velocity spiral)', () => {
    const w = new OpenWorld(7), bot = new OpenBot(0.25);
    w.asteroids = [];
    spawnEnemy(w, 'raider', new Vector3(120, 20, -180));
    spawnEnemy(w, 'raider', new Vector3(-110, -15, -210));
    for (let i = 0; i < 60 * 30 && w.enemies.length > 0; i++) {
      w.player.shield = 100;
      w.step(bot.think(w, DT), DT);
      w.events = [];
    }
    expect(w.combat.secs).toBeGreaterThan(3);
    expect(w.combat.avgDeficit).toBeLessThan(0.75);
    expect(w.combat.tot).toBeGreaterThan(0.3);
  });
  it('slides through a hard turn instead of changing direction with its nose, then comes round', () => {
    const w = quiet(5); let slip = 0;
    w.player.vel.set(0, 0, -HELM.speed.full); w.helm.throttle = 1;
    w.step({ ...idle, dPitch: HELM.throw }, DT);
    for (let i = 0; i < 90; i++) { w.step(idle, DT); slip = Math.max(slip, w.fwd.angleTo(w.player.vel)); expect(w.felt.length()).toBeLessThan(HELM.push.main + HELM.push.side * 1.5); }
    expect(slip).toBeGreaterThan(0.35);
    w.step({ ...idle, dPitch: -HELM.throw }, DT);
    for (let i = 0; i < 60 * 5; i++) w.step(idle, DT);
    expect(w.fwd.angleTo(w.player.vel)).toBeLessThan(0.06);
  });
  it('keeps the throttle where it was put, with a stop at zero before reverse', () => {
    const w = quiet(5);
    for (let i = 0; i < 90; i++) w.step({ ...idle, forward: 1 }, DT);
    expect(w.helm.throttle).toBe(1);
    for (let i = 0; i < 240; i++) w.step(idle, DT);
    expect(w.player.vel.length()).toBeCloseTo(HELM.speed.full, 0);
    for (let i = 0; i < 66; i++) w.step({ ...idle, forward: -1 }, DT);
    expect(w.helm.throttle).toBe(0);
    for (let i = 0; i < 90; i++) w.step({ ...idle, forward: -1 }, DT);
    expect(w.helm.throttle).toBeLessThan(-0.3);
  });
  it('gives enemies weight too: none can turn or accelerate faster than its hull allows', () => {
    const w = new OpenWorld(8), bot = new OpenBot(0.3), was = new Map<number, { v: Vector3; f: Vector3 }>();
    for (let i = 0; i < 60 * 240; i++) {
      w.step(bot.think(w, DT), DT);
      // Scraping or striking rock is a knock like any other: what's measured here is what engines alone can do.
      const knocked = w.events.some((e) => ['blast', 'wave', 'impact', 'rip', 'kill', 'shift', 'spark', 'crack'].includes(e.t)) || w.tether.mode !== 'idle';
      w.events = [];
      for (const e of w.enemies) {
        const f = new Vector3(0, 0, -1).applyQuaternion(e.quat), o = was.get(e.id);
        if (o) expect(f.angleTo(o.f) / DT).toBeLessThan(MASS[e.type].turn * 1.06);
        if (o && !knocked && !w.insideRock(e.pos, e.radius * 0.7)) expect(e.vel.distanceTo(o.v) / DT).toBeLessThan((MASS[e.type].main + MASS[e.type].side) * 1.4);
        was.set(e.id, { v: e.vel.clone(), f });
      }
    }
    expect(was.size).toBeGreaterThan(3);
  });
  it('drops out of a travel burn before it hits anything, from any side', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const w = quiet(seed), s = w.sites.find((x) => x.id === (seed % 2 ? '0,0,-1' : '0,0,-2'))!, dir = new Vector3(Math.sin(seed), Math.cos(seed * 2) * 0.6, 1).normalize();
      w.origin.copy(s.pos).addScaledVector(dir, 16000);
      w.radius = 1;
      w.face(Math.atan2(dir.x, dir.z), Math.asin(-dir.y));
      let hits = 0, why = '';
      for (let i = 0; i < 60 * 40 && !why; i++) {
        w.step({ ...idle, travel: i === 1 }, DT);
        for (const e of w.events) { if (e.t === 'hurt') hits++; if (e.t === 'travel' && e.state === 'off') why = e.why; }
        w.events = [];
      }
      expect(why).toBe('near');
      expect(hits).toBe(0);
      expect(w.player.vel.length()).toBeLessThanOrEqual(O.travel.exitSpeed + 1);
    }
  });
});

describe('who comes after you', () => {
  const alone = (type: EnemyType, z: number) => { const w = quiet(5); w.asteroids = []; w.sites = []; const e = spawnEnemy(w, type, new Vector3(0, 0, z)); e.quat.identity(); w.events = []; return { w, e }; };
  const run = (w: OpenWorld, secs: number, each?: () => void) => { const seen: OpenWorld['events'] = []; for (let i = 0; i < secs / DT; i++) { w.player.shield = 100; w.step(idle, DT); seen.push(...w.events); w.events = []; each?.(); } return seen; };

  it('no ship turns faster than its own hull allows, whatever it is', () => {
    for (const type of ['lancer', 'sapper', 'warden', 'hulk', 'capital'] as const) {
      const { w, e } = alone(type, -300), f = new Vector3(), was = new Vector3(0, 0, -1);
      w.player.vel.set(40, 0, -30);
      was.applyQuaternion(e.quat);
      run(w, 20, () => { f.set(0, 0, -1).applyQuaternion(e.quat); if (e.age > ARRIVE.time + 0.1) expect(f.angleTo(was) / DT).toBeLessThan(MASS[type].turn * 1.06); was.copy(f); });
    }
  });
  it('a lancer shoots from far off, moves on after every shot, and runs when you close in', () => {
    const { w, e } = alone('lancer', -380);
    let at: Vector3 | null = null, moved = 0;
    let aim = 0;
    const shots = run(w, 30, () => { if (at) moved = Math.max(moved, e.pos.distanceTo(at)); if (aim > 0 && e.railAim === 0) at = e.pos.clone(); aim = e.railAim; }).filter((x) => x.t === 'rail' && x.owner === e.id);
    expect(shots.length).toBeGreaterThan(1);
    expect(moved).toBeGreaterThan(60);
    e.pos.copy(w.player.pos).add(new Vector3(0, 0, -90)); e.vel.set(0, 0, 0); e.railAim = 0; e.state = 'circle';
    run(w, 5);
    expect(e.pos.distanceTo(w.player.pos)).toBeGreaterThan(170);
  });
  it('a sapper leaves its mines where you are going', () => {
    const { w, e } = alone('sapper', -200);
    w.helm.throttle = 1;
    let closest = 1e9, laid = 0;
    run(w, 24, () => { for (const m of w.mines) if (m.owner === e.id) { laid++; closest = Math.min(closest, m.pos.distanceTo(w.player.pos)); } });
    expect(laid).toBeGreaterThan(0);
    expect(closest).toBeLessThan(60);
  });
  it('a warden takes the sting out of hits on its friends until its emitter is gone', () => {
    const { w, e } = alone('warden', -200), friend = spawnEnemy(w, 'hulk', new Vector3(50, 0, -200)), core = friend.modules.find((m) => m.kind === 'core')!;
    run(w, 0.1);
    expect(friend.guard).toBe(e.id); expect(e.guard).toBe(0);
    let was = friend.core; w.hitModule(friend, core, 10, true, 'pulse'); const covered = was - friend.core;
    e.modules = e.modules.filter((m) => m.kind !== 'emitter');
    run(w, 0.1);
    was = friend.core; w.hitModule(friend, core, 10, true, 'pulse');
    expect(covered).toBeLessThan((was - friend.core) * 0.4);
  });
  it('a great ship is the same from the same number, wears its guns on its skin, and hides the far ones', () => {
    for (let seed = 1; seed < 40; seed++) {
      const c = commission(seed), balls = ballsOf(c);
      expect(commission(seed)).toEqual(c);
      for (const { part: [kind, x, y, z] } of capitalParts(c)) {
        const d = Math.min(...balls.map((b) => b.at.distanceTo(new Vector3(x, y, z)) - b.r));
        expect(d, `${c.style} ${kind}`).toBeGreaterThan(-3); expect(d, `${c.style} ${kind}`).toBeLessThan(kind === 'rail' ? 30 : 9);
      }
    }
    const w = quiet(5); w.time = 700; w.radius -= 200 * KM;
    expect(w.challenge()).toBe(true);
    const e = w.enemies.at(-1)!;
    run(w, ARRIVE.time + 1);
    expect(e.vel.length()).toBeLessThan(25);
    expect(e.pos.distanceTo(w.player.pos)).toBeLessThan(1300);
    // Look at it from right above: every gun you can pick faces up at you.
    w.player.pos.copy(e.pos).addScaledVector(new Vector3(0, 1, 0).applyQuaternion(e.quat), e.radius + 120); w.player.vel.copy(e.vel);
    const to = new Vector3().subVectors(e.pos, w.player.pos).normalize();
    w.face(Math.atan2(-to.x, -to.z), Math.asin(to.y));
    w.step(idle, DT);
    if (w.assist) expect(w.assist.module.out!.clone().applyQuaternion(e.quat).dot(to)).toBeLessThan(0.25);
    w.player.hull = 1; w.player.shield = 10; w.events = [];
    w.killEnemy(e, true, 'rip');
    expect(w.player.hull).toBe(2); expect(w.player.shield).toBe(100);
    expect(w.events.some((x) => x.t === 'capital' && x.state === 'killed')).toBe(true);
    expect(KIND.capital.light).toBe(false);
  });
});

describe('putting a run away', () => {
  it('comes back where it was, in the same space, with the same things done', () => {
    const w = new OpenWorld(77), bot = new OpenBot(0.3), p = w.player;
    for (let i = 0; i < 60 * 60 * 6; i++) { w.step(bot.think(w, DT), DT); w.events = []; }
    const kept = JSON.parse(JSON.stringify(w.save())) as ReturnType<OpenWorld['save']>, r = OpenWorld.resume(kept), at = w.abs(p.pos, new Vector3());
    expect(r.abs(r.player.pos, new Vector3()).distanceTo(at)).toBeLessThan(0.01);
    expect(r.gap).toBeCloseTo(w.gap, 1);
    expect(r.fwd.angleTo(w.fwd)).toBeLessThan(0.02);
    expect([r.time, r.score, r.kills, r.player.hull, r.player.shield]).toEqual([w.time, w.score, w.kills, p.hull, p.shield]);
    expect(r.player.slots).toEqual(p.slots);
    expect(r.sites.map((s) => `${s.id} ${s.gone}`).sort()).toEqual(w.sites.map((s) => `${s.id} ${s.gone}`).sort());
    // Nothing is announced or guarded twice, and saving what was loaded changes nothing.
    r.step(idle, DT);
    expect(r.events.some((e) => e.t === 'place' || e.t === 'taken')).toBe(false);
    const again = OpenWorld.resume(kept).save();
    expect({ ...again, owed: 0, hunt: 0, vel: 0 }).toEqual({ ...kept, owed: 0, hunt: 0, vel: 0 });
  });
  it('leaving in the middle of a fight does not get you out of it', () => {
    const w = quiet(5); w.time = 700;
    for (const t of ['raider', 'raider', 'hulk'] as const) spawnEnemy(w, t, new Vector3(0, 0, -200));
    const r = OpenWorld.resume(w.save());
    expect(r.enemies.length).toBe(0);
    for (let i = 0; i < 60 * 9; i++) r.step(idle, DT);
    expect(r.enemies.length).toBeGreaterThan(0);
  });
});

describe('the front', () => {
  it('always comes on, faster the further ahead you are, and takes places for good', () => {
    const w = quiet(9), speed = w.frontSpeed;
    w.radius -= 200 * KM;
    expect(w.frontSpeed).toBeGreaterThan(speed);
    const s = w.sites.find((x) => x.id === '0,0,-1')!;
    w.origin.copy(s.pos).add(new Vector3(0, 0, -30000));
    w.radius = s.pos.distanceTo(w.star) + 10;
    for (let i = 0; i < 30; i++) w.step(idle, DT);
    expect(s.gone).toBe(true);
    w.origin.add(new Vector3(0, 0, -900 * KM));
    for (let i = 0; i < 30; i++) w.step(idle, DT);
    w.origin.copy(s.pos).add(new Vector3(0, 0, -30000));
    for (let i = 0; i < 30; i++) w.step(idle, DT);
    expect(w.sites.find((x) => x.id === s.id)?.gone).toBe(true);
  });
  it('kills you if you stay in it, and can be outrun if you leave', () => {
    const stay = quiet(3), run = quiet(3);
    for (const w of [stay, run]) w.radius += w.gap - 60;
    for (let i = 0; i < 60 * 20; i++) {
      stay.step(idle, DT); stay.events = [];
      run.step({ ...idle, forward: 1, travel: i === 1 }, DT); run.events = [];
    }
    expect(stay.player.dead).toBe(true);
    expect(run.player.dead).toBe(false);
    expect(run.gap).toBeGreaterThan(3000);
  });
  it('planet umbra damps heat and pressure waves, and rocks shatter once into flying debris', () => {
    const open = quiet(9), shade = quiet(9);
    const p = shade.planets.find((x) => x.kind === 'moon') ?? shade.planets[0]!;
    const away = p.pos.clone().sub(shade.star).normalize();
    // Put `shade` directly inside the moon's leeward shadow cone, at 20 km from the front (well inside heatFrom = 130 km).
    shade.origin.copy(p.pos).addScaledVector(away, p.radius * 2.0);
    shade.radius = shade.origin.distanceTo(shade.star) - 20 * KM;
    const side = new Vector3(-away.z, 0, away.x).normalize();
    // Move `open` clear of the moon's shadow cone at the exact same 20 km front distance.
    open.origin.copy(p.pos).addScaledVector(away, p.radius * 2.0).addScaledVector(side, p.radius * 3);
    open.radius = open.origin.distanceTo(open.star) - 20 * KM;
    expect(shade.sheltered).toBe(true);
    expect(open.sheltered).toBe(false);
    expect(open.heat).toBeGreaterThan(0.2);
    expect(shade.heat).toBeLessThan(open.heat * 0.45);
    // Fire a pressure wave right across both ships: sheltered ship takes much weaker wave power!
    const waveR = (w: OpenWorld) => w.radius + w.gap - 10;
    shade.waves = [waveR(shade)]; open.waves = [waveR(open)];
    shade.events = []; open.events = [];
    shade.step(idle, DT); open.step(idle, DT);
    const sWave = shade.events.find((e) => e.t === 'wave' && e.hit);
    const oWave = open.events.find((e) => e.t === 'wave' && e.hit);
    expect(sWave && sWave.t === 'wave' ? sWave.power : 1).toBeLessThan((oWave && oWave.t === 'wave' ? oWave.power : 0) * 0.35);

    // Rock shattering: move the front across a nearby rock and verify it shatters once into physical chunks.
    const rw = quiet(9);
    const site = rw.sites.find((s) => s.rocks.length > 0)!;
    const rock = site.rocks[0];
    const absRock = site.pos.clone().add(rock.pos);
    rw.origin.copy(absRock).add(new Vector3(0, 0, -200));
    rw.radius = absRock.distanceTo(rw.star) - rock.radius * 0.35;
    rw.events = [];
    let impacts = 0;
    for (let i = 0; i < 24; i++) {
      rw.step(idle, DT);
      impacts += rw.events.filter((e) => e.t === 'impact').length;
      rw.events = [];
    }
    expect(impacts).toBeGreaterThanOrEqual(1);
    expect(rw.bodies.some((b) => b.shape === 'chunk' && b.vel.length() > 40)).toBe(true);
  });
});

describe('a lancer', () => {
  it('hits a pilot who holds a course, and misses one who keeps turning', () => {
    const rate = (input: Partial<Input>) => {
      let shots = 0, hits = 0;
      for (let seed = 1; seed < 7; seed++) {
        const w = quiet(seed); Object.assign(w, { nextCapital: 1e9, time: 600 });
        spawnEnemy(w, 'lancer', new Vector3(0, 40, -420));
        for (let i = 0; i < 60 * 45; i++) {
          w.player.shield = 100; w.player.hull = 3;
          w.step({ ...idle, throttle: 0.6, ...input }, DT);
          for (const e of w.events) { if (e.t === 'rail' && e.owner !== 0) shots++; if (e.t === 'hurt' && e.cause === 'rail') hits++; }
          w.events = [];
        }
      }
      return hits / shots;
    };
    expect(rate({})).toBeGreaterThan(0.55);
    expect(rate({ dPitch: 0.35 })).toBeLessThan(0.15);
  });
});

describe('Phase 4 & 5: Modular arsenal, blueprint forge, and vast-system survival loop', () => {
  it('rolls and fires all 10 modular weapon chassis across barrel/payload/manufacturer mods', () => {
    const w = quiet(42);
    w.asteroids = [];
    const target = spawnEnemy(w, 'hulk', new Vector3(0, 0, -140));
    target.vel.set(0, 0, 0);
    w.face(0, 0);
    for (let i = 0; i < ALL_WEAPONS.length; i++) {
      const kind = ALL_WEAPONS[i];
      const spec = rollWeaponSpec(kind, 100 + i * 37, true);
      const st = resolveStats(kind, spec);
      expect(st.ammo).toBeGreaterThan(0);
      expect(st.damage).toBeGreaterThan(0);
      expect(spec.tag.length).toBeGreaterThan(0);
      w.player.slots[0] = { kind, ammo: st.ammo, max: st.ammo, cooldown: 0, charge: 0, heat: 0, spec };
      if (kind === 'rail') {
        for (let k = 0; k < 25; k++) w.step({ ...idle, fire: [true, false, false, false] }, DT);
        w.step({ ...idle, fire: [false, false, false, false] }, DT);
      } else {
        w.step({ ...idle, fire: [true, false, false, false] }, DT);
      }
      expect(w.player.slots[0]!.ammo).toBeLessThan(st.ammo);
    }
    // Verify enemy forge builds cleanly across all 4 manufacturers & new ship classes (interceptor & gunship)!
    const makers = new Set<string>();
    for (let s = 1; s <= 24; s++) {
      makers.add(makerFromSeed(s));
      for (const type of ['interceptor', 'gunship'] as const) {
        const built = hunter({ type, look: s * 97, capital: null, mounts: [] });
        expect(built.cast.position.length).toBeGreaterThan(300);
        expect(built.marks.length).toBeGreaterThanOrEqual(4);
      }
    }
    expect(makers.size).toBe(Object.keys(MAKER_PROFILES).length);
  });

  it('computes real site TTI countdowns, gravity-assist slingshots, orbital zones, and Heliopause Escape Gate', () => {
    const w = quiet(17);
    const site = w.sites[0];
    expect(site).toBeDefined();
    // Place player & front 40s behind site -> enters CRITICAL SALVAGE state!
    w.origin.copy(site.pos);
    w.radius = site.pos.distanceTo(w.star) - O.front.speed * 40;
    expect(w.siteTTI(site)).toBeGreaterThan(10);
    expect(w.isCritical(site)).toBe(true);

    // Gravity-assist slingshot: skimming past a world with the drive lit throws you on faster than the drive alone would.
    const p = w.planets.find((x) => x.kind === 'giant' && !x.ring && x.zone > 1)!;
    const away = p.pos.clone().sub(w.star).normalize();
    const tang = new Vector3(-away.z, 0, away.x).normalize();
    w.origin.copy(p.pos).addScaledVector(away, p.radius * 1.4);
    w.player.pos.set(0, 0, 0);
    w.face(Math.atan2(-tang.x, -tang.z), Math.asin(tang.y));
    for (let i = 0; i < 60 * 4; i++) w.step({ ...idle, travel: i === 1 }, DT);
    expect(w.travel).toBe('on');
    expect(w.slingshot).toBeGreaterThan(0.1);

    // Flying through the Heliopause Escape Gate triggers Zone 4 + escaped event!
    w.origin.copy(w.space.escapeGate.pos);
    w.player.pos.set(0, 0, 0);
    w.events = [];
    w.step(idle, DT);
    expect(w.zone).toBe(4);
    expect(w.escaped).toBe(true);
    expect(w.events.some((e) => e.t === 'escaped')).toBe(true);
  });
});

describe('a long run', () => {
  it('has no built-in end: a careful pilot is still flying after half an hour', () => {
    for (const seed of [77, 154, 231]) {
      const w = new OpenWorld(seed), bot = new OpenBot(0.05);
      let places = 0;
      for (let i = 0; i < 60 * 60 * 30 && !w.player.dead; i++) { w.step(bot.think(w, DT), DT); places += w.events.filter((e) => e.t === 'place').length; w.events = []; }
      expect(w.player.dead).toBe(false);
      expect(places).toBeGreaterThan(5);
      expect(w.kills).toBeGreaterThan(20);
      expect(Number.isFinite(w.player.pos.length())).toBe(true);
    }
  }, 60000);
});
