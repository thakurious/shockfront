import type { SavedRun } from '../sim/openWorld';
import type { Voyage } from './log';

const KEY = 'shockfront.run', LOG = 'shockfront.run.log', list = (a: unknown, n?: number) => Array.isArray(a) && (n === undefined || (a.length === n && a.every(Number.isFinite)));

/** One run, kept in this browser. Dying ends it. */
export function keep(run: SavedRun, log: Voyage) { try { localStorage.setItem(KEY, JSON.stringify(run)); localStorage.setItem(LOG, JSON.stringify(log)); } catch { /* No room or a private window: the run just isn't kept. */ } }
export function drop() { try { localStorage.removeItem(KEY); localStorage.removeItem(LOG); } catch { /* As above. */ } }
/** The run in progress, if there is one and it can be read. */
export function kept(): SavedRun | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SavedRun | null;
    const sound = s?.v === 2 && [s.seed, s.rng, s.time, s.score, s.radius, s.shield, s.hull, s.hunt, s.owed, s.nextWave, s.nextCapital, s.throttle].every(Number.isFinite) && s.hull > 0 && list(s.at, 3) && list(s.vel, 3) && list(s.quat, 4) && list(s.slots) && s.slots.length === 4 && list(s.waves) && list(s.found) && list(s.armed) && list(s.loose);
    return sound ? s : null;
  } catch { return null; }
}
/** What the flight recorder had on it, if that can be read too. */
export function keptLog(): Voyage | null {
  try {
    const d = JSON.parse(localStorage.getItem(LOG) ?? 'null') as Voyage | null;
    return d && [d.time, d.score, d.distance, d.places, d.regions, d.maxMult].every(Number.isFinite) && list(d.marks) && list(d.shield) && list(d.trophies) && d.kills && d.parts ? d : null;
  } catch { return null; }
}
