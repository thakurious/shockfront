import { Vector3 } from 'three';
import { Rng } from '../sim/rng';
import type { Cast } from './kit';

/** One broken piece: its share of the casting, how far each corner is from the break, and where its middle was. */
export interface Shard { cast: Cast; rim: Float32Array; at: [number, number, number]; radius: number }

/** Break a casting along random planes between `count` points on it. */
export function breakUp(c: Cast, count: number, seed: number): Shard[] {
  const r = new Rng(seed * 7919 + 101), n = c.position.length / 3, tris = n / 3, P = (i: number, out = new Vector3()) => out.fromArray(c.position, i * 3);
  let half = 0;
  const v = new Vector3(), points: Vector3[] = [];
  for (let i = 0; i < n; i += 7) half = Math.max(half, P(i, v).length());
  for (let tries = 0; points.length < count && tries < 3000; tries++) { const p = P(r.int(n)); if (points.every((o) => o.distanceTo(p) > ((half * 1.5) / Math.cbrt(count)) * (1 - tries / 3000))) points.push(p); }
  const near = (p: Vector3): [number, number] => { let a = 1e9, b = 1e9, k = 0; for (let i = 0; i < points.length; i++) { const d = points[i].distanceTo(p); if (d < a) { b = a; a = d; k = i; } else if (d < b) b = d; } return [k, b - a]; };
  const own: number[][] = points.map(() => []), mid = new Vector3();
  for (let t = 0; t < tris; t++) { mid.set(0, 0, 0); for (let j = 0; j < 3; j++) mid.add(P(t * 3 + j, v)); own[near(mid.divideScalar(3))[0]].push(t); }
  return own.flatMap((list, k) => {
    if (list.length < 20) return [];
    const m = list.length * 3, take = <T extends Float32Array | Int8Array | Uint8Array>(src: T, w: number): T => { const out = new (src.constructor as new (n: number) => T)(m * w); list.forEach((t, i) => out.set(src.subarray(t * 3 * w, (t + 1) * 3 * w) as never, i * 3 * w)); return out; };
    const cast: Cast = { position: take(c.position, 3), normal: take(c.normal, 4), uv: take(c.uv, 2), color: take(c.color, 4), surf: take(c.surf, 4) }, rim = new Float32Array(m), at = new Vector3();
    for (let i = 0; i < m; i++) { v.fromArray(cast.position, i * 3); at.add(v); const [o, d] = near(v); rim[i] = o === k ? d : -d; }
    at.divideScalar(m);
    let radius = 0;
    for (let i = 0; i < m; i++) radius = Math.max(radius, v.fromArray(cast.position, i * 3).distanceTo(at));
    return [{ cast, rim, at: at.toArray(), radius }];
  });
}
