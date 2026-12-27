import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Recorder } from '../src/recorder';
import { CHASSIS } from '../src/sim/arsenal';
import { Bot } from '../src/sim/bot';
import { planMount } from '../src/sim/weapons';
import type { Slot, WeaponKind } from '../src/sim/types';
import { World } from '../src/sim/world';
import { T } from '../src/tuning';

const slot = (kind: WeaponKind, ammo = CHASSIS[kind].ammo): Slot => ({ kind, ammo, max: CHASSIS[kind].ammo, cooldown: 0, charge: 0, heat: 0 });

describe('where a new weapon goes', () => {
  it('prefers a free mount, then topping up, then replacing a spent one', () => {
    expect(planMount([slot('flak', 2), null], 'flak')).toEqual({ slot: 1, action: 'mount' });
    expect(planMount([slot('flak'), slot('rail'), slot('mine'), null], 'flak')).toEqual({ slot: 3, action: 'mount' });
    expect(planMount([slot('rail'), slot('flak', 2)], 'flak')).toEqual({ slot: 1, action: 'refill' });
    expect(planMount([slot('rail', 0), slot('mine')], 'flak')).toEqual({ slot: 0, action: 'replace' });
    expect(planMount([slot('rail'), slot('mine')], 'flak')).toBeNull();
  });
});

describe('flight recorder', () => {
  it('agrees with the simulation after a whole run', () => {
    const w = new World(3), bot = new Bot(1), rec = new Recorder();
    for (let i = 0; i < 120 * 1200 && !w.player.dead; i++) {
      w.step(bot.think(w, 1 / 120), 1 / 120);
      rec.tick(w, 1 / 120);
      for (const e of w.events) rec.handle(e, w);
      w.events = [];
    }
    const d = rec.data;
    expect(d.kills.raider + d.kills.hulk).toBe(w.kills);
    expect(d.totalParts).toBe(w.rips);
    expect(d.sector).toBe(w.sector);
    expect(d.maxRisk).toBeGreaterThan(1);
    expect(d.marks.filter((m) => m.kind === 'sector')).toHaveLength(w.sector);
    expect(d.distance).toBeGreaterThan(1000);
    if (w.player.dead) {
      expect(d.cause).not.toBeNull();
      expect(d.marks.filter((m) => m.kind === 'hull')).toHaveLength(T.player.hull);
    }
    expect(d.shield.length).toBeLessThanOrEqual(1201);
    expect(d.shield.every(([t, s], i) => s >= 0 && s <= 1 && (!i || t > d.shield[i - 1][0]))).toBe(true);
  }, 60_000);
});

describe('records', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  });
  it('keeps bests, carries over the old best score, and restarts the daily each day', async () => {
    const { logRun, readRecords, dailySeed } = await import('../src/records');
    localStorage.setItem('shockfront.best', '900');
    const run = { ...Recorder.blank(), score: 500, sector: 4, time: 80 };
    expect(logRun(run, '2026-12-26').best.score).toBe(900);
    logRun({ ...run, score: 1200 }, null);
    const r = readRecords();
    expect([r.runs, r.best.score, r.best.sector, r.daily.score]).toEqual([2, 1200, 4, 500]);
    logRun({ ...run, score: 100 }, '2026-12-27');
    expect(readRecords().daily).toEqual({ date: '2026-12-27', score: 100 });
    expect(dailySeed('2026-12-26')).toBe(dailySeed('2026-12-26'));
    expect(dailySeed('2026-12-26')).not.toBe(dailySeed('2026-12-27'));
  });
});
