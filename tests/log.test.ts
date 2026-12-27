import { beforeEach, describe, expect, it } from 'vitest';
import { enter, Log, logbook } from '../src/open/log';
import { OpenBot } from '../src/sim/openBot';
import { OpenWorld } from '../src/sim/openWorld';

const DT = 1 / 60;
const fly = (w: OpenWorld, log: Log, seconds: number, bot = new OpenBot(0.05)) => {
  for (let i = 0; i < seconds * 60 && !w.player.dead; i++) { w.step(bot.think(w, DT), DT); for (const e of w.events) log.handle(e, w); w.events = []; log.tick(w, DT); }
};

describe('the flight log', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) } });
  });

  it('agrees with the run it watched', () => {
    const w = new OpenWorld(11), log = new Log();
    log.begin(w, null); fly(w, log, 300);
    const d = log.data;
    expect(d.time).toBeCloseTo(w.time, 0);
    expect(d.score).toBe(w.score);
    expect(Object.values(d.kills).reduce((a, b) => a + b, 0)).toBe(w.kills);
    expect(d.regions).toBe(d.marks.filter((m) => m.kind === 'region').length);
  });

  it('carries on where it was when a run is put away and taken up again', () => {
    const w = new OpenWorld(11), log = new Log();
    log.begin(w, '2026-12-26'); fly(w, log, 200);
    const saved = JSON.parse(JSON.stringify(log.pack())), run = JSON.parse(JSON.stringify(w.save()));
    const w2 = OpenWorld.resume(run), log2 = new Log();
    log2.resume(w2, saved);
    expect(log2.data.kills).toEqual(log.data.kills);
    expect(log2.data.regions).toBe(log.data.regions);
    expect(log2.data.daily).toBe('2026-12-26');
  });

  it('keeps the best of every run, and the day apart', () => {
    const w = new OpenWorld(3), a = new Log(), b = new Log();
    a.begin(w, '2026-12-26'); Object.assign(a.data, { score: 900, time: 60, trophies: ['Harrow Queen'] }); enter(a.data);
    b.begin(w, null); Object.assign(b.data, { score: 400, time: 600 });
    expect(enter(b.data).best.score).toBe(900);
    const book = logbook();
    expect(book.runs).toBe(2);
    expect(book.best).toMatchObject({ score: 900, time: 600 });
    expect(book.daily).toEqual({ date: '2026-12-26', score: 900 });
    expect(book.trophies).toEqual(['Harrow Queen']);
  });
});
