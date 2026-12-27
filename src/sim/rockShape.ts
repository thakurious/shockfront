import { Vector3 } from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { Rng } from './rng';

export const ROCK_SHAPES = 6;
/** Tall split columns, numbered after the boulders: X is thickness, Y is height, Z runs along the wall. */
export const CLIFF_SHAPES = 3;

/**
 * Rocks of the open world, as a distance from the centre for every direction (about 1 at most). Drawing and
 * collisions both ask this, so you hit what you see even on a slab two kilometres long.
 *
 * Broken rather than round: random planes cut the body into faces, then noise roughens them.
 */
export function rockShape(seed: number): (d: Vector3) => number {
  const r = new Rng(seed * 7919 + 13), noise = new ImprovedNoise(), o = seed * 11.7;
  const slab = seed % 3 === 0, planes = Array.from({ length: 15 }, (_, i) => {
    const z = r.range(-1, 1), a = r.range(0, Math.PI * 2), k = Math.sqrt(1 - z * z), n = new Vector3(k * Math.cos(a), z, k * Math.sin(a));
    // Slabs get two broad parallel faces, the way layered rock splits.
    if (slab && i < 2) n.set(0.12, i ? -1 : 1, 0.08).normalize();
    return { n, c: slab && i < 2 ? r.range(0.3, 0.42) : r.range(0.55, 0.92) };
  });
  // Corners knocked off those faces, small enough to read as chips.
  for (let i = 0; i < 24; i++) { const z = r.range(-1, 1), a = r.range(0, Math.PI * 2), k = Math.sqrt(1 - z * z); planes.push({ n: new Vector3(k * Math.cos(a), z, k * Math.sin(a)), c: r.range(0.8, 0.97) }); }
  const big = blocks(r.int(1e6)), small = blocks(r.int(1e6));
  return (d) => {
    let h = 1;
    for (const { n, c } of planes) {
      const k = d.dot(n);
      if (k > 0.05) h = Math.min(h, c / k);
    }
    const x = d.x * h, y = d.y * h, z = d.z * h, at = (f: number, k: number) => noise.noise(x * f + o + k, y * f, z * f);
    return h * (0.9 + big(x * 2.3, y * 2.3, z * 2.3) * 0.1 + small(x * 6.1, y * 6.1, z * 6.1) * 0.035 - Math.max(0, 1 - Math.abs(at(1.9, 9)) * 14) * 0.035 + at(15, 3) * 0.014);
  };
}
/** Stone comes away in blocks. How far each block stands out, 0 to 1, for a point in a field of them. */
function blocks(seed: number) {
  const N = 16, at = new Float32Array(N ** 3 * 4), r = new Rng(seed);
  for (let i = 0; i < at.length; i++) at[i] = r.next();
  return (x: number, y: number, z: number) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    let best = 9, out = 0;
    for (let i = X - 1; i <= X + 1; i++) for (let j = Y - 1; j <= Y + 1; j++) for (let k = Z - 1; k <= Z + 1; k++) {
      const n = (((i & 15) * 16 + (j & 15)) * 16 + (k & 15)) * 4, dx = i + at[n] - x, dy = j + at[n + 1] - y, dz = k + at[n + 2] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < best) { best = d; out = at[n + 3]; }
    }
    return out;
  };
}
function cliffShape(seed: number): (d: Vector3) => number {
  const r = new Rng(seed * 6151 + 29), noise = new ImprovedNoise(), o = seed * 7.3, half = [r.range(0.36, 0.46), r.range(0.88, 0.98), r.range(0.36, 0.44)];
  const planes = half.flatMap((c, i) => [-1, 1].map((s) => ({ n: new Vector3().setComponent(i, s).add(new Vector3(r.range(-0.14, 0.14), r.range(-0.06, 0.06), r.range(-0.14, 0.14))).normalize(), c })));
  // Corners broken off, and one long diagonal split.
  for (let i = 0; i < 7; i++) planes.push({ n: new Vector3(r.range(-1, 1), r.range(-0.9, 0.9), r.range(-1, 1)).normalize(), c: r.range(0.6, 0.82) });
  for (let i = 0; i < 26; i++) planes.push({ n: new Vector3(r.range(-1, 1), r.range(-0.7, 0.7), r.range(-1, 1)).normalize(), c: r.range(0.74, 0.98) });
  const big = blocks(r.int(1e6)), mid = blocks(r.int(1e6)), small = blocks(r.int(1e6));
  return (d) => {
    let h = 1;
    for (const { n, c } of planes) { const k = d.dot(n); if (k > 0.05) h = Math.min(h, c / k); }
    // Sampled on the face, in blocks taller than they're wide, so slabs stand proud and cracks run the height of it.
    const x = d.x * h, y = d.y * h, z = d.z * h, split = Math.max(0, 1 - Math.abs(noise.noise(x * 3.1 + o, y * 0.7 + 9, z * 3.1 + o)) * 13);
    return h * (0.86 + big(x * 2.6, y * 1.1, z * 2.6) * 0.15 + mid(x * 6.3, y * 3.4, z * 6.3) * 0.055 + small(x * 14, y * 9, z * 14) * 0.02 - split * 0.055 + noise.noise(x * 17 + o, y * 13, z * 17) * 0.01);
  };
}
const shapes: ((d: Vector3) => number)[] = [];
export const shapeOf = (variant: number) => (shapes[variant] ??= variant < ROCK_SHAPES ? rockShape(variant + 1) : cliffShape(variant - ROCK_SHAPES + 1));
