import { Rng } from './rng';

export type SectorKind = 'belt' | 'wrecks' | 'convoy' | 'nest' | 'lane' | 'burn';

export interface SectorDef {
  name: string;
  /** What you go there for, and what it costs. Shown on the jump rings, so they must stay true to the numbers below. */
  gain: string;
  risk: string;
  rocks: number; // share of the usual rock count
  wrecks: number; // share of the usual wreckage
  guns: number; // loose weapons floating near where you arrive
  ships: number; // how many ships each group brings
  hulks: number; // chance that a big enough group includes a Hulk
  front: number; // speed of the front
  score: number; // everything you score here
  drive: number; // how fast kills and rips charge the jump drive
  hull: number; // hull sections mended on arrival
}

export const SECTORS: Record<SectorKind, SectorDef> = {
  belt: { name: 'Rock belt', gain: 'Rocks to hide behind and swing from', risk: 'Tight flying', rocks: 1.3, wrecks: 1, guns: 0, ships: 1, hulks: 0.45, front: 1, score: 1, drive: 1, hull: 0 },
  wrecks: { name: 'Wreck field', gain: 'Loose guns to grab', risk: 'Little cover', rocks: 0.45, wrecks: 1.8, guns: 7, ships: 1.1, hulks: 0.45, front: 1, score: 1, drive: 1, hull: 0 },
  convoy: { name: 'Convoy route', gain: 'Railguns and mines to steal', risk: 'Hulks in every group', rocks: 0.7, wrecks: 0.8, guns: 0, ships: 1.15, hulks: 1, front: 0.9, score: 1, drive: 1.1, hull: 0 },
  nest: { name: 'Raider nest', gain: 'Drive charges 50% faster', risk: 'Raiders in packs', rocks: 0.9, wrecks: 1, guns: 0, ships: 1.5, hulks: 0.1, front: 1, score: 1, drive: 1.5, hull: 0 },
  lane: { name: 'Quiet lane', gain: 'Mends one hull section', risk: 'Half the score', rocks: 0.7, wrecks: 0.7, guns: 2, ships: 0.7, hulks: 0.3, front: 0.9, score: 0.5, drive: 1.2, hull: 1 },
  burn: { name: 'Burn line', gain: 'Double score', risk: 'The front runs 35% faster', rocks: 0.8, wrecks: 1.2, guns: 2, ships: 1.1, hulks: 0.5, front: 1.35, score: 2, drive: 1, hull: 0 },
};
export const SECTOR_KINDS = Object.keys(SECTORS) as SectorKind[];

/** Layout has its own generator per sector, so everyone on the same seed gets the same rocks and jumps however they flew. */
export const sectorRng = (seed: number, sector: number) => new Rng((seed ^ Math.imul(sector + 1, 0x9e3779b1)) >>> 0);

/** Three different places to go next. Every third jump always includes a chance to mend. */
export function offerJumps(rng: Rng, sector: number, from: SectorKind): SectorKind[] {
  const pool = SECTOR_KINDS.filter((k) => k !== from && k !== 'lane'), out: SectorKind[] = [];
  if (sector % 3 === 0 && from !== 'lane') out.push('lane');
  while (out.length < 3) out.push(...pool.splice(rng.int(pool.length), 1));
  // Shuffle, so the mend isn't always on the same side.
  for (let i = 2; i > 0; i--) { const j = rng.int(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
