import type { RunSummary } from './recorder';
import type { EnemyType } from './sim/types';

/** One finished run, as kept in the log. Runs from before there were sectors don't have one. */
export interface LoggedRun { at: number; score: number; sector?: number; time: number; kills: number; parts: number; daily: string | null }
export interface Records {
  runs: number;
  time: number;
  distance: number;
  kills: Record<EnemyType, number>;
  parts: { flak: number; rail: number; mine: number; plate: number };
  best: { score: number; sector: number; time: number; mult: number };
  daily: { date: string; score: number };
  recent: LoggedRun[];
}

const KEY = 'shockfront.records';
const fresh = (): Records => ({
  runs: 0, time: 0, distance: 0, kills: noKills(), parts: { flak: 0, rail: 0, mine: 0, plate: 0 },
  best: { score: Number(localStorage.getItem('shockfront.best') ?? 0), sector: 0, time: 0, mult: 1 }, daily: { date: '', score: 0 }, recent: [],
});

/** Every kind of ship, commonest first. */
export const FLEET: EnemyType[] = ['raider', 'lancer', 'sapper', 'warden', 'hulk', 'capital'];
export const noKills = (): Record<EnemyType, number> => ({ raider: 0, lancer: 0, sapper: 0, warden: 0, hulk: 0, capital: 0 });
export const allKills = (k: Record<EnemyType, number>) => FLEET.reduce((n, t) => n + k[t], 0);

export function readRecords(): Records {
  try {
    const base = fresh(), saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Records>;
    return { ...base, ...saved, best: { ...base.best, ...saved.best }, kills: { ...base.kills, ...saved.kills } };
  } catch { return fresh(); }
}

/** Add a finished run. Returns the records as they were before it, so the results can be compared with them. */
export function logRun(r: RunSummary, daily: string | null): Records {
  const before = readRecords(), now = structuredClone(before);
  now.runs++;
  now.time += r.time;
  now.distance += r.distance;
  for (const k of FLEET) now.kills[k] += r.kills[k];
  for (const k of ['flak', 'rail', 'mine', 'plate'] as const) now.parts[k] += r.parts[k];
  now.best = {
    score: Math.max(before.best.score, r.score), sector: Math.max(before.best.sector, r.sector),
    time: Math.max(before.best.time, r.time), mult: Math.max(before.best.mult, r.maxMult),
  };
  if (daily) now.daily = { date: daily, score: Math.max(r.score, before.daily.date === daily ? before.daily.score : 0) };
  now.recent = [{ at: Date.now(), score: r.score, sector: r.sector, time: r.time, kills: allKills(r.kills), parts: r.totalParts, daily }, ...before.recent].slice(0, 8);
  localStorage.setItem(KEY, JSON.stringify(now));
  return before;
}

/** Days change at midnight UTC, so everyone has the same battlefield at the same time. */
export const today = () => new Date().toISOString().slice(0, 10);
export const dailySeed = (date: string) => {
  let n = 2166136261;
  for (const c of `shockfront ${date}`) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return (n >>> 1) || 1;
};
export const dayName = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
