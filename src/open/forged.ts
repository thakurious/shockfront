import * as THREE from 'three/webgpu';
import type { Cast } from '../forge/kit';
import type { Shard } from '../forge/shatter';
import type { Piece } from './debris';

/** Workbench output, ready to draw. Packed small: a kilometre of ship is a lot of plates. */
export function toGeometry(c: Cast): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), put = (name: string, a: THREE.TypedArray, n: number, unit = false) => g.setAttribute(name, new THREE.BufferAttribute(a, n, unit));
  put('position', c.position, 3); put('normal', c.normal, 4, true); put('uv', c.uv, 2); put('color', c.color, 4, true); put('surf', c.surf, 4, true);
  return g;
}

/** A broken ship's pieces, ready to throw. `rim` says how far every corner is from the break, so the edge can be torn and hot. */
export const toPieces = (shards: Shard[]): Piece[] => shards.map((s) => { const g = toGeometry(s.cast); g.setAttribute('rim', new THREE.BufferAttribute(s.rim, 1)); return { geometry: g, at: new THREE.Vector3(...s.at), radius: s.radius }; });
