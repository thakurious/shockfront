import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Bot } from '../src/sim/bot';
import { spawnEnemy } from '../src/sim/enemies';
import { SECTORS } from '../src/sim/sectors';
import type { Input, SimEvent } from '../src/sim/types';
import { fireRail, launchMine } from '../src/sim/weapons';
import { World } from '../src/sim/world';
import { T } from '../src/tuning';

const DT = 1 / 120;
const idle = (over: Partial<Input> = {}): Input => ({ dYaw: 0, dPitch: 0, forward: 0, strafe: 0, drift: false, dash: false, tether: false, fire: [false, false, false, false], ...over });

/** An empty sector with no ships and a front that stays put, so one rule can be looked at alone. */
function empty(): World {
  const w = new World(1);
  w.asteroids = [];
  w.bodies = [];
  w.front = -1e6;
  w.events = [];
  (w as unknown as { updateGroups: () => void }).updateGroups = () => {};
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

    const fired = run(w, 6, idle({ fire: [true, false, false, false] }), () => w.player.slots[0]!.ammo === 0).filter((x) => x.t === 'flak' || x.t === 'critical');
    // Held down it overheats, and every hot burst costs two.
    const hot = fired.filter((x) => x.t === 'flak' && x.hot).length;
    expect(hot).toBeGreaterThan(0);
    expect(fired.filter((x) => x.t === 'flak').length + hot).toBeGreaterThanOrEqual(T.flak.ammo);
    expect(fired.some((x) => x.t === 'critical')).toBe(true);
    run(w, 0.1, idle());
    const thrown = run(w, 0.1, idle({ fire: [true, false, false, false] }));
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
    w.hurtPlayer(500, new Vector3(), 'rock');
    expect(w.player.hull).toBe(T.player.hull);
    w.hurtPlayer(500, new Vector3(), 'rock');
    expect(w.player.hull).toBe(T.player.hull);
  });
});

describe('the front', () => {
  it('takes rocks, wreckage and ships, and gives nothing for them', () => {
    const w = empty();
    w.asteroids = [{ pos: new Vector3(0, 100, 300), radius: 10, variant: 0, quat: new Quaternion() }];
    w.addBody('chunk', new Vector3(60, 0, 300), new Vector3(), 2, 1e9);
    const e = dummy(w, 'hulk', -300);
    w.front = -200;
    const seen = run(w, 0.1, idle());
    expect([w.asteroids.length, w.bodies.length, e.dead, w.score, w.kills]).toEqual([0, 0, true, 0, 0]);
    expect(seen.some((x) => x.t === 'burnt')).toBe(true);
  });

  it('pays more the closer you fly, up to four times', () => {
    const w = empty(), at = (gap: number) => { w.front = -gap; w.chain = 0; w.score = 0; w.addScore(100); return w.score; };
    expect([T.front.riskFar + 1, T.front.riskFar - 1, T.front.riskMid - 1, T.front.riskNear - 1].map(at)).toEqual([100, 200, 300, 400]);
  });

  it('burns through the shield and then the hull if you stay in it, but gives you time to leave', () => {
    const w = empty();
    w.front = 5;
    const seen = run(w, 1, idle({ forward: -1 }));
    expect(w.player.dead).toBe(false);
    expect(w.player.shield).toBeLessThan(T.player.shield);
    run(w, 8, idle({ forward: -1 }), () => w.player.dead);
    expect(w.player.dead).toBe(true);
    expect(seen.every((x) => x.t !== 'hurt' || x.cause === 'front')).toBe(true);
  });

  it('keeps guns warm, and hot guns hit harder', () => {
    const w = empty();
    w.player.slots[2] = { kind: 'rail', ammo: 5, max: 5, cooldown: 0, charge: 0, heat: 0 };
    w.front = -T.front.burnRange - 5;
    run(w, 1.5, idle({ forward: 0 }), () => { w.front = -w.player.pos.z - 40; return false; });
    expect(w.player.slots[2]!.heat).toBeGreaterThan(0.3);
    const hit = (boost: number) => { const v = empty(), e = dummy(v, 'hulk', 100); fireRail(v, new Vector3(0, 3.4, 0), new Vector3(0, 0, -1), 0, 1, boost); return e.maxCore - e.core; };
    expect(hit(T.heat.damage)).toBeCloseTo(hit(1) * T.heat.damage, 5);
  });
});

describe('jumping', () => {
  const jumpTo = (w: World, i: number) => { w.player.pos.copy(w.gates[i].pos); w.player.pos.z += 5; w.step(idle({ forward: 1 }), DT); };

  it('needs a full drive, then takes you where the ring said', () => {
    const w = empty();
    w.enemies = [];
    jumpTo(w, 1);
    expect(w.sector).toBe(1);
    w.player.pos.set(0, 0, 0);
    w.charge(9);
    const to = w.gates[2].to;
    w.player.slots[3] = { kind: 'flak', ammo: 3, max: 8, cooldown: 0, charge: 0, heat: 0 };
    jumpTo(w, 2);
    expect([w.sector, w.kind, w.drive]).toEqual([2, to, 0]);
    expect(w.player.pos.length()).toBe(0);
    expect(w.gap).toBe(T.front.gap);
    expect(w.player.slots[3]?.ammo).toBe(3);
    expect(w.events.some((e) => e.t === 'jump' && e.score > 0)).toBe(true);
  });

  it('brings a towed part along', () => {
    const w = empty(), o = w.addBody('plate', new Vector3(5, -1, -1), new Vector3(), 2, 40);
    w.tether.mode = 'hold'; w.tether.body = o; o.held = true;
    w.charge(9);
    o.pos.copy(w.gates[0].pos);
    jumpTo(w, 0);
    expect(w.bodies).toContain(o);
    expect(o.pos.length()).toBeLessThan(30);
  });

  it('offers three different places, a mend every third time, and the same ones to everyone on a seed', () => {
    const plan = (idle: number) => {
      const w = new World(77), out: string[] = [];
      for (let i = 0; i < 9; i++) {
        for (let k = 0; k < idle; k++) w.rng.next();
        out.push(w.gates.map((g) => g.to).join());
        expect(new Set(w.gates.map((g) => g.to)).size).toBe(3);
        expect(w.gates.some((g) => g.to === w.kind)).toBe(false);
        if (w.sector % 3 === 0 && w.kind !== 'lane') expect(w.gates.some((g) => g.to === 'lane')).toBe(true);
        w.enterSector(w.gates[0].to);
      }
      return out;
    };
    expect(plan(0)).toEqual(plan(5));
  });

  it('sectors do what their rings promise', () => {
    expect(SECTORS.nest.drive).toBe(1.5);
    expect(SECTORS.burn.front).toBe(1.35);
    expect(SECTORS.burn.score).toBe(2);
    expect(SECTORS.lane.score).toBe(0.5);
    const w = empty();
    w.player.hull = 1;
    w.enterSector('lane');
    expect(w.player.hull).toBe(2);
    w.enterSector('wrecks');
    expect(w.bodies.filter((b) => b.weapon)).toHaveLength(SECTORS.wrecks.guns);
    expect(w.player.hull).toBe(2);
  });
});

describe('whole runs', () => {
  /** Play several seeds and report how long the bot lasted. */
  function playMany(sloppy: number, seeds: number, limit: number) {
    const totals: Record<string, number> = {}, lived: number[] = [], sectors: number[] = [];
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
          expect(w.outside(p.pos)).toBeLessThan(200);
          expect(p.vel.length()).toBeLessThan(400);
          expect(w.bodies.length).toBeLessThan(220);
          expect(w.shots.length).toBeLessThan(600);
          for (const e of w.enemies) expect(Number.isFinite(e.pos.length())).toBe(true);
        }
      }
      lived.push(Math.round(i * DT));
      sectors.push(w.sector);
    }
    console.log(`sloppy ${sloppy}: lived ${lived.join(' ')} s, sectors ${sectors.join(' ')}`, JSON.stringify(totals));
    return { totals, lived, sectors };
  }
  const median = (n: number[]) => [...n].sort((x, y) => x - y)[n.length >> 1];

  it('a careful bot uses every verb and gets a full-length run', () => {
    const { totals, lived, sectors } = playMany(0, 5, 1200);
    for (const t of ['crack', 'rip', 'equip', 'kill', 'throw', 'flak', 'rail', 'mineLaunch', 'critical', 'driveReady', 'jump', 'burnt']) expect(totals[t] ?? 0, t).toBeGreaterThan(0);
    expect(median(lived)).toBeGreaterThan(8 * 60);
    expect(median(lived)).toBeLessThan(16 * 60);
    expect(median(sectors)).toBeGreaterThan(7);
  }, 120_000);

  it('a clumsy bot sees a few sectors, then loses', () => {
    const { lived, sectors } = playMany(1, 7, 1200);
    expect(median(lived)).toBeGreaterThan(3 * 60);
    expect(median(lived)).toBeLessThan(11 * 60);
    expect(median(sectors)).toBeGreaterThan(2);
  }, 120_000);

  it('the same seed and inputs give the same run', () => {
    const play = () => {
      const w = new World(42), bot = new Bot();
      for (let i = 0; i < 40 / DT; i++) { w.step(bot.think(w, DT), DT); w.events = []; }
      return [w.score, w.sector, w.player.pos.toArray()];
    };
    expect(play()).toEqual(play());
  }, 30_000);
});
