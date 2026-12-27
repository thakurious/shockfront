import { Recorder, type RunSummary } from '../recorder';
import { FLEET, PART_KEYS, allKills, noKills, noParts } from '../records';
import type { OpenWorld } from '../sim/openWorld';
import type { EnemyType, SimEvent } from '../sim/types';
import type { World } from '../sim/world';

/** What a run through open space adds to the flight recorder. */
export interface Voyage extends RunSummary {
  places: number; cleared: number; regions: number;
  /** Named ships broken. */
  trophies: string[];
  /** The day whose sky this is, if it's the one everybody gets. */
  daily: string | null;
}
const blank = (daily: string | null): Voyage => ({ ...Recorder.blank(), places: 0, cleared: 0, regions: 0, trophies: [], daily });

export class Log extends Recorder {
  override data: Voyage = blank(null);

  begin(w: OpenWorld, daily: string | null) {
    this.reset();
    this.data = blank(daily);
    this.region(w.regions[0]?.name ?? '', 0);
  }
  /** Go on with a run that was put away. Its own notes may be missing; the run itself is what counts. */
  resume(w: OpenWorld, saved: Voyage | null) {
    this.begin(w, saved?.daily ?? null);
    if (saved) Object.assign(this.data, saved, { cause: null });
  }
  private region(name: string, t: number) { this.data.regions++; this.data.marks.push({ t, kind: 'region', name }); }

  override handle(e: SimEvent, w: World) {
    super.handle(e, w);
    const d = this.data;
    if (e.t === 'region') this.region(e.name, w.time);
    else if (e.t === 'place') d.places++;
    else if (e.t === 'cleared') d.cleared++;
    else if (e.t === 'capital' && e.state === 'killed') d.trophies.push(e.ship.name);
  }
  /** Small enough to put away every few seconds. */
  pack(): Voyage { return { ...this.data, shield: this.data.shield.map(([t, s]) => [Math.round(t * 10) / 10, Math.round(s * 100) / 100]), marks: this.data.marks.slice(-400) }; }
}

export interface LoggedVoyage { at: number; score: number; time: number; kills: number; places: number; daily: string | null }
export interface Logbook {
  runs: number; time: number; distance: number;
  kills: Record<EnemyType, number>;
  parts: RunSummary['parts'];
  trophies: string[];
  best: { score: number; time: number; places: number; mult: number };
  daily: { date: string; score: number };
  recent: LoggedVoyage[];
}
const KEY = 'shockfront.logbook';
const empty = (): Logbook => ({ runs: 0, time: 0, distance: 0, kills: noKills(), parts: noParts(), trophies: [], best: { score: 0, time: 0, places: 0, mult: 1 }, daily: { date: '', score: 0 }, recent: [] });

export function logbook(): Logbook {
  try {
    const base = empty(), s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Logbook>;
    return { ...base, ...s, best: { ...base.best, ...s.best }, kills: { ...base.kills, ...s.kills }, parts: { ...base.parts, ...s.parts } };
  } catch { return empty(); }
}

/** Enter a finished run. Returns the book as it was before, so the results can be compared with it. */
export function enter(r: Voyage): Logbook {
  const before = logbook(), now = structuredClone(before), top = Math.max;
  now.runs++; now.time += r.time; now.distance += r.distance;
  for (const k of FLEET) now.kills[k] = (now.kills[k] ?? 0) + (r.kills[k] ?? 0);
  for (const k of PART_KEYS) now.parts[k] = (now.parts[k] ?? 0) + (r.parts[k] ?? 0);
  now.trophies = [...r.trophies, ...before.trophies].slice(0, 40);
  now.best = { score: top(before.best.score, r.score), time: top(before.best.time, r.time), places: top(before.best.places, r.places), mult: top(before.best.mult, r.maxMult) };
  if (r.daily) now.daily = { date: r.daily, score: top(r.score, before.daily.date === r.daily ? before.daily.score : 0) };
  now.recent = [{ at: Date.now(), score: r.score, time: r.time, kills: allKills(r.kills), places: r.places, daily: r.daily }, ...before.recent].slice(0, 8);
  try { localStorage.setItem(KEY, JSON.stringify(now)); } catch { /* A private window: this run just isn't remembered. */ }
  return before;
}
