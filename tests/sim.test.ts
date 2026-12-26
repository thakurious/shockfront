import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Bot } from '../src/sim/bot';
import { spawnEnemy } from '../src/sim/enemies';
import type { Input, SimEvent } from '../src/sim/types';
import { fireRail, launchMine } from '../src/sim/weapons';
import { World } from '../src/sim/world';
import { T } from '../src/tuning';

const DT = 1 / 120;
const idle = (over: Partial<Input> = {}): Input => ({ dYaw: 0, dPitch: 0, forward: 0, strafe: 0, drift: false, dash: false, tether: false, fire: [false, false], ...over });

/** An empty arena with no waves, so one rule can be looked at alone. */
function empty(): World {
  const w = new World(1);
  w.asteroids = [];
  w.bodies = [];
  w.rest = 1e9;
  (w as unknown as { updateWaves: () => void }).updateWaves = () => {};
  return w;
}

function run(w: World, seconds: number, input: Input | ((w: World) => Input), until?: () => boolean): SimEvent[] {
  const seen: SimEvent[] = [];
  for (let i = 0; i < seconds / DT; i++) {
    w.step(typeof input === 'function' ? input(w) : input, DT);
    seen.push(...w.events);
    w.events = [];
    if (until?.()) break;
  }
  return seen;
}

/** Hold an enemy still, in front of the player. */
function dummy(w: World, type: 'raider' | 'hulk', dist: number) {
  const e = spawnEnemy(w, type, new Vector3(0, 3.4, -dist));
  e.timer = e.railCd = e.mineCd = 1e9;
  if (type === 'raider') e.state = 'windup'; // creeps towards the player, never fires
  return e;
}

describe('flight', () => {
  it('drifting keeps your heading while you turn', () => {
    const w = empty();
    run(w, 1.5, idle({ forward: 1 }));
    const before = w.player.vel.clone().normalize();
    run(w, 0.5, idle({ drift: true, dYaw: 0.03 }));
    expect(w.player.vel.clone().normalize().dot(before)).toBeGreaterThan(0.99);
    expect(w.fwd.dot(before)).toBeLessThan(0);
  });

  it('leaving a charged drift turns momentum onto the crosshair', () => {
    const w = empty();
    run(w, 1.5, idle({ forward: 1 }));
    run(w, 1.2, idle({ drift: true, dYaw: Math.PI / 2 / (1.2 / DT) }));
    const seen = run(w, DT, idle());
    expect(seen.some((e) => e.t === 'driftKick')).toBe(true);
    expect(w.player.vel.clone().normalize().dot(w.fwd)).toBeGreaterThan(0.9);
    expect(w.player.vel.length()).toBeGreaterThan(T.flight.forward);
  });
});

describe('crack, rip, use, throw', () => {
  it('goes all the way round the loop on a raider', () => {
    const w = empty();
    const e = dummy(w, 'raider', 50);
    const gun = e.modules.find((m) => m.kind === 'flak')!;
    w.player.shield = 20;
    w.player.vel.set(0, 0, 0);
    run(w, 3, idle({ forward: -1 }), () => gun.cracked || e.dead);
    expect(gun.cracked).toBe(true);
    expect(e.dead).toBe(false);

    const seen = run(w, 3, idle({ forward: -1, tether: true }), () => w.player.slots[0] !== null);
    expect(seen.some((x) => x.t === 'rip')).toBe(true);
    expect(w.player.slots[0]?.kind).toBe('flak');
    expect(w.player.slots[0]?.ammo).toBe(T.flak.ammo);
    expect(w.player.shield).toBeGreaterThan(20 + T.player.shieldOnRip - 1);

    const fired = run(w, 6, idle({ fire: [true, false] }), () => w.player.slots[0]!.ammo === 0);
    expect(fired.filter((x) => x.t === 'flak')).toHaveLength(T.flak.ammo);
    expect(fired.some((x) => x.t === 'critical')).toBe(true);
    run(w, 0.1, idle());
    const thrown = run(w, 0.1, idle({ fire: [true, false] }));
    expect(thrown.some((x) => x.t === 'throw' && x.bomb)).toBe(true);
    expect(w.player.slots[0]).toBeNull();
  });

  it('hulks survive losing a part and ram once disarmed', () => {
    const w = empty();
    const e = dummy(w, 'hulk', 80);
    for (const kind of ['rail', 'mine'] as const) {
      const m = e.modules.find((x) => x.kind === kind)!;
      w.hitModule(e, m, 99, true, 'test');
      expect(m.cracked).toBe(true);
      e.modules = e.modules.filter((x) => x !== m);
    }
    expect(e.dead).toBe(false);
    run(w, 0.1, idle());
    expect(e.state).toBe('ram');
  });

  it('thrown wreckage hurts what it hits', () => {
    const w = empty();
    const e = dummy(w, 'raider', 60);
    w.addBody('chunk', new Vector3(0, 0, -12), new Vector3(), 2, 100);
    e.modules.forEach((m) => (m.cracked = false));
    w.player.quiet = 1e9;
    run(w, 1, idle({ tether: true }), () => w.tether.mode === 'hold');
    expect(w.tether.mode).toBe('hold');
    run(w, 0.05, idle());
    const seen = run(w, 1.5, idle({ tether: true }));
    expect(seen.some((x) => x.t === 'throw')).toBe(true);
    expect(e.dead || e.core < e.maxCore || e.modules.some((m) => m.cracked)).toBe(true);
  });
});

describe('shared physics', () => {
  it('an armed gravity mine bends a rail shot', () => {
    const w = empty();
    launchMine(w, new Vector3(18, 0, -100), new Vector3(), 0);
    w.mines[0].arm = 0;
    fireRail(w, new Vector3(), new Vector3(0, 0, -1), 0, 1);
    const shot = w.events.find((e) => e.t === 'rail')!;
    expect(shot.t === 'rail' && shot.path.at(-1)!.x).toBeGreaterThan(30);
  });

  it('a mine drags raiders together', () => {
    const w = empty();
    const a = dummy(w, 'raider', 120), b = dummy(w, 'raider', 120);
    a.pos.x = -35; b.pos.x = 35;
    launchMine(w, new Vector3(0, 0, -120), new Vector3(), 0);
    w.player.quiet = 1e9;
    let closest = Infinity;
    run(w, 3.5, idle({ forward: -1 }), () => { closest = Math.min(closest, a.pos.distanceTo(b.pos)); return false; });
    expect(closest).toBeLessThan(40);
  });

  it("enemies' own fire hurts other enemies", () => {
    const w = empty();
    const shooter = dummy(w, 'hulk', 200), victim = dummy(w, 'raider', 100);
    fireRail(w, shooter.pos, new Vector3(0, 0, 1), shooter.id, 1);
    expect(victim.dead || victim.core < victim.maxCore).toBe(true);
  });
});

describe('fairness', () => {
  it('emptying the shield never also costs hull', () => {
    const w = empty();
    w.player.shield = 5;
    w.hurtPlayer(500, new Vector3());
    expect(w.player.hull).toBe(T.player.hull);
    w.hurtPlayer(500, new Vector3());
    expect(w.player.hull).toBe(T.player.hull);
  });
});

describe('whole runs', () => {
  /** Play several seeds and report how long the bot lasted. */
  function playMany(sloppy: number, seeds: number, limit: number) {
    const totals: Record<string, number> = {}, lived: number[] = [], waves: number[] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      const w = new World(seed), bot = new Bot(sloppy);
      let i = 0;
      for (; i < limit / DT && !w.player.dead; i++) {
        w.step(bot.think(w, DT), DT);
        for (const e of w.events) totals[e.t] = (totals[e.t] ?? 0) + 1;
        w.events = [];
        if (i % 120 === 0) {
          const p = w.player;
          expect(Number.isFinite(p.pos.length() + p.vel.length())).toBe(true);
          expect(p.pos.length()).toBeLessThan(T.arena.radius * 1.6);
          expect(p.vel.length()).toBeLessThan(400);
          expect(w.bodies.length).toBeLessThan(220);
          expect(w.shots.length).toBeLessThan(600);
          for (const e of w.enemies) expect(Number.isFinite(e.pos.length())).toBe(true);
        }
      }
      lived.push(Math.round(i * DT));
      waves.push(w.wave);
    }
    console.log(`sloppy ${sloppy}: lived ${lived.join(' ')} s, waves ${waves.join(' ')}`, JSON.stringify(totals));
    return { totals, lived, waves };
  }
  const median = (n: number[]) => [...n].sort((x, y) => x - y)[n.length >> 1];

  it('a careful bot uses every verb and gets far', () => {
    const { totals, waves } = playMany(0, 6, 300);
    for (const t of ['crack', 'rip', 'equip', 'kill', 'throw', 'flak', 'rail', 'mineLaunch', 'critical', 'wave']) expect(totals[t] ?? 0, t).toBeGreaterThan(0);
    expect(median(waves)).toBeGreaterThan(8);
  }, 60_000);

  it('a clumsy bot gets a real run, then loses', () => {
    const { lived, waves } = playMany(1, 9, 420);
    expect(median(lived)).toBeGreaterThan(60);
    expect(median(lived)).toBeLessThan(400);
    expect(median(waves)).toBeGreaterThan(3);
  }, 60_000);

  it('the same seed and inputs give the same run', () => {
    const play = () => {
      const w = new World(42), bot = new Bot();
      for (let i = 0; i < 40 / DT; i++) { w.step(bot.think(w, DT), DT); w.events = []; }
      return [w.score, w.wave, w.player.pos.toArray()];
    };
    expect(play()).toEqual(play());
  }, 30_000);
});
