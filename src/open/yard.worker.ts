import { hunter, type Foe } from '../forge/hunters';
import { far, type Cast } from '../forge/kit';
import { breakUp, type Shard } from '../forge/shatter';
import { litter, minehead, vessel, type HullSpec } from '../forge/vessel';

/** `rough` asks only for the version seen from afar: a tenth of the size. */
export type Order = ({ hull: HullSpec } | { mine: number } | { litter: number; items: Parameters<typeof litter>[1] } | { foe: Foe }) & { rough?: boolean };
/** What comes back. Enemies also bring their flames and the pieces they'll come apart into. */
export interface Delivery { near: Cast | null; away: Cast; marks: number[]; scale: number; shards: Shard[] }

self.onmessage = (e: MessageEvent<Order>) => {
  const o = e.data, foe = 'foe' in o ? hunter(o.foe) : null;
  const near = foe ? foe.cast : 'hull' in o ? vessel(o.hull).cast : 'mine' in o ? minehead(o.mine) : litter((o as { litter: number }).litter, (o as { items: Parameters<typeof litter>[1] }).items), away = far(near, foe ? 0.22 : 0.16);
  const shards = foe && 'foe' in o ? breakUp(near, { raider: 9, interceptor: 9, lancer: 10, sapper: 10, warden: 14, gunship: 14, hulk: 17, capital: 26 }[o.foe.type], o.foe.look % 9973) : [];
  const own = (c: Cast) => Object.values(c).map((a) => (a as Uint8Array).buffer);
  const out: Delivery = { near: o.rough ? null : near, away, marks: foe?.marks ?? [], scale: foe?.scale ?? 1, shards };
  (self as unknown as Worker).postMessage(out, [...(o.rough ? [] : own(near)), ...own(away), ...shards.flatMap((s) => [...own(s.cast), s.rim.buffer])] as Transferable[]);
};
