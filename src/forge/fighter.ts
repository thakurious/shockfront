import { Vector3 } from 'three';
import { Forge, lerp3, vec, type Cast, type Cladding, type Paint } from './kit';

const CREAM: Paint = { c: [0.225, 0.222, 0.182], metal: 0.12, rough: 0.6, layer: 6 };
const OLIVE: Paint = { c: [0.105, 0.108, 0.083], metal: 0.12, rough: 0.64, layer: 6 };
const FRAME: Paint = { c: [0.05, 0.05, 0.048], metal: 0.6, rough: 0.6, layer: 1 };
const STEEL: Paint = { c: [0.15, 0.148, 0.142], metal: 0.85, rough: 0.42, layer: 1 };
const SOOT: Paint = { c: [0.035, 0.033, 0.031], metal: 0.7, rough: 0.55, layer: 0 };
const GLASS: Paint = { c: [0.012, 0.016, 0.02], metal: 0.2, rough: 0.06, layer: 3 };
const lampOf = (r: number, g: number, b: number): Paint => ({ c: [r, g, b], metal: 0, rough: 0.5, layer: 3, glow: 1 });
const RED = lampOf(1, 0.04, 0.015), AMBER = lampOf(0.42, 0.15, 0.025), EMBER = lampOf(0.3, 0.075, 0.012);

/** Where the exhausts end, for the plumes: out to each side, up, back, and how wide. */
export const NOZZLES = { x: 1.98, y: 0.06, z: 2.92, wide: 0.36 };

/** The ship you fly: a stubby armoured hull between two engines, forked at the front, plated like something meant to be repaired. */
export function fighter(): Cast {
  const f = new Forge(41), skin: Cladding = { size: 0.62, lift: 0.024, gap: 0.018, bevel: 0.015, paint: CREAM, under: FRAME, accent: OLIVE, accents: 0.1, vents: 0.05, hatches: 0.34, bays: 0.03 };
  // Corners of the hull going round: top, shoulder, waist, belly, and the same back up the other side.
  const ring = (z: number, a: number, ay: number, w: number, wy: number, s: number, sy: number, b: number, by: number) => [vec(-a, ay, z), vec(a, ay, z), vec(w, wy, z), vec(s, sy, z), vec(b, by, z), vec(-b, by, z), vec(-s, sy, z), vec(-w, wy, z)];
  const hull = [
    ring(-2.05, 0.46, 0.44, 1.02, 0.2, 0.98, -0.3, 0.55, -0.52),
    ring(-1.1, 0.62, 0.7, 1.24, 0.34, 1.18, -0.42, 0.78, -0.7),
    ring(0.35, 0.74, 0.9, 1.38, 0.44, 1.3, -0.48, 0.92, -0.8),
    ring(1.7, 0.72, 0.84, 1.3, 0.38, 1.24, -0.46, 0.88, -0.76),
    ring(2.5, 0.62, 0.55, 1.12, 0.22, 1.06, -0.4, 0.78, -0.66),
  ];
  f.loft(hull, (side, bay) => ({ ...skin, accents: side === 0 ? 0.04 : side > 2 && side < 6 ? 0.45 : 0.1, vents: bay === 2 ? 0.16 : 0.03 }));
  f.face(hull[0], FRAME, vec(0, 0, -1));
  f.face(hull[4], FRAME, vec(0, 0, 1));

  // The fork: two armoured prongs with the guns' sights between them.
  f.both((s) => {
    const prong = (z: number, x: number, w: number, y: number, h: number) => [vec(s * x - w * 0.62, y + h, z), vec(s * x + w * 0.62, y + h, z), vec(s * x + w, y + h * 0.3, z), vec(s * x + w, y - h * 0.7, z), vec(s * x + w * 0.6, y - h, z), vec(s * x - w * 0.6, y - h, z), vec(s * x - w, y - h * 0.7, z), vec(s * x - w, y + h * 0.3, z)];
    const rings = [prong(-3.35, 0.7, 0.13, -0.02, 0.13), prong(-3.1, 0.72, 0.22, 0, 0.24), prong(-2, 0.8, 0.3, 0.1, 0.4), prong(-0.7, 0.84, 0.32, 0.36, 0.5), prong(0.2, 0.86, 0.24, 0.62, 0.36)];
    f.loft(rings, (side, bay) => ({ ...skin, size: 0.5, accents: side > 2 && side < 6 ? 0.6 : bay === 0 ? 1 : 0.06, hatches: 0.2, bays: 0 }));
    f.face(rings[0], STEEL, vec(0, 0, -1));
    // Your own gun, one barrel to a prong: jacket, bare steel, and a brake burnt black.
    const gun = (z: number) => vec(s * 0.7, -0.02, z);
    f.tube(gun(-3.32), gun(-3.62), 0.085, 0.075, 12, SOOT); for (let i = 0; i < 4; i++) f.tube(gun(-3.38 - i * 0.065), gun(-3.41 - i * 0.065), 0.1, 0.1, 12, STEEL);
    f.tube(gun(-3.62), gun(-4.02), 0.05, 0.046, 12, STEEL); f.tube(gun(-4.0), gun(-4.24), 0.078, 0.078, 12, SOOT, { caps: false }); f.tube(gun(-4.24), gun(-4.05), 0.052, 0.045, 12, SOOT, { caps: false, inside: true }); f.tube(gun(-4.24), gun(-4.238), 0.078, 0.052, 12, STEEL, { caps: false });
    for (const k of [0, 1]) f.both((d) => f.box(vec(s * 0.7 + d * 0.076, -0.02, -4.08 - k * 0.075), vec(0.02, 0.07, 0.035), FRAME, 0.003));
    // Rails along the deck.
    f.box(vec(s * 0.5, 0.93, 0.95), vec(0.1, 0.09, 1.5), OLIVE, 0.02);
    for (const z of [0.4, 0.95, 1.5]) f.box(vec(s * 0.5, 0.96, z), vec(0.15, 0.11, 0.1), STEEL, 0.015);
  });

  // Sight ball in its ring, between the prongs.
  f.tube(vec(0, 0.72, -0.72), vec(0, 0.92, -0.72), 0.42, 0.38, 20, STEEL, { caps: true });
  f.tube(vec(0, 0.92, -0.72), vec(0, 0.98, -0.72), 0.31, 0.28, 20, SOOT);
  f.box(vec(0, 1.06, -0.72), vec(0.36, 0.2, 0.4), OLIVE, 0.05);
  f.both((s) => { f.tube(vec(s * 0.1, 1.07, -0.9), vec(s * 0.1, 1.07, -1.02), 0.065, 0.065, 12, SOOT); f.tube(vec(s * 0.1, 1.07, -1.02), vec(s * 0.1, 1.07, -1.03), 0.05, 0.05, 12, GLASS); });
  // The pilot's window: a slot of dark glass under a brow.
  const pane = (x0: number, x1: number) => f.plate([vec(x0, 0.52, -1.98), vec(x1, 0.52, -1.98), vec(x1 * 0.98, 0.72, -1.3), vec(x0 * 0.98, 0.72, -1.3)], vec(0, 0.95, -0.3).normalize(), 0.06, 0.02, GLASS);
  pane(-0.36, -0.03); pane(0.03, 0.36);
  f.box(vec(0, 0.76, -1.18), vec(0.84, 0.1, 0.16), CREAM, 0.03);

  // Deck: a raised spine with a hatch, a grille, handholds and a little mast.
  const deck = (z0: number, y0: number, z1: number, y1: number, w: number, p: Paint, lift: number) => { const a = [vec(-w, y0, z0), vec(w, y0, z0), vec(w, y1, z1), vec(-w, y1, z1)], n = new Vector3().subVectors(a[1], a[0]).cross(new Vector3().subVectors(a[3], a[0])).normalize(); if (n.y < 0) n.negate(); f.plate(a, n, lift, lift * 0.55, p); };
  deck(-0.1, 0.9, 0.9, 0.93, 0.34, CREAM, 0.09);
  deck(0.98, 0.93, 1.66, 0.9, 0.34, CREAM, 0.08);
  deck(0.1, 0.99, 0.62, 1.01, 0.2, OLIVE, 0.045);
  for (let i = 0; i < 6; i++) f.box(vec(0, 1.0, 1.06 + i * 0.09), vec(0.42, 0.05, 0.045), SOOT, 0.008);
  f.tube(vec(0.42, 0.9, 1.5), vec(0.42, 1.42, 1.58), 0.014, 0.008, 6, STEEL);
  f.box(vec(0.42, 1.16, 1.54), vec(0.1, 0.03, 0.05), STEEL, 0.005);

  // Stern: a deep-set loading door in a heavy frame, lamps at its corners.
  const door = 2.52;
  f.box(vec(0, 0.47, door + 0.1), vec(1.28, 0.13, 0.34), CREAM, 0.035);
  f.box(vec(0, -0.6, door + 0.1), vec(1.42, 0.13, 0.34), OLIVE, 0.035);
  f.both((s) => { f.box(vec(s * 0.8, -0.06, door + 0.08), vec(0.2, 0.96, 0.3), CREAM, 0.045); f.box(vec(s * 0.8, 0.33, door + 0.25), vec(0.11, 0.07, 0.04), AMBER, 0.008); f.box(vec(s * 0.8, -0.44, door + 0.25), vec(0.13, 0.07, 0.04), EMBER, 0.008); });
  f.clad(vec(-0.68, 0.4, door), vec(0.68, 0.4, door), vec(0.68, -0.52, door), vec(-0.68, -0.52, door), vec(0, 0, 1), { ...skin, size: 0.42, paint: { ...FRAME, c: [0.075, 0.075, 0.07] }, accents: 0, vents: 0.1, hatches: 0.6, lift: 0.045, bays: 0.12 });
  for (const y of [-0.3, 0.02, 0.28]) f.box(vec(0, y, door + 0.07), vec(1.3, 0.035, 0.05), STEEL, 0.008);

  // Engines: a ribbed barrel under three slabs of armour, on a short pylon.
  const { x, y, z, wide } = NOZZLES;
  f.both((s) => {
    const at = (dx: number, dy: number, dz: number) => vec(s * (x + dx), y + dy, dz);
    f.box(at(-0.62, 0.02, 0.95), vec(0.7, 0.3, 1.7), STEEL, 0.06);
    f.box(at(-0.6, 0.19, 0.9), vec(0.6, 0.07, 1.3), CREAM, 0.02);
    f.tube(at(0, 0, -0.62), at(0, 0, 2.1), 0.44, 0.46, 20, FRAME);
    // Intake.
    f.tube(at(0, 0, -0.95), at(0, 0, -0.6), 0.36, 0.47, 20, STEEL, { caps: false }); f.tube(at(0, 0, -0.95), at(0, 0, -0.5), 0.33, 0.2, 20, SOOT, { caps: false, inside: true }); f.tube(at(0, 0, -0.52), at(0, 0, -0.5), 0.2, 0.2, 12, SOOT);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI; f.box(at(0, 0, -0.8), vec(Math.abs(Math.cos(a)) * 0.62 + 0.03, Math.abs(Math.sin(a)) * 0.62 + 0.03, 0.02), SOOT, 0); if (i > 1) break; }
    // Armour in eight sides, open on the inside so the barrel shows.
    const shell = (r0: number, zz: number) => Array.from({ length: 8 }, (_, i) => { const a = ((i + 0.5) / 8) * Math.PI * 2; return at(Math.cos(a) * r0 * 1.06, Math.sin(a) * r0, zz); });
    f.loft([shell(0.5, -0.45), shell(0.6, -0.1), shell(0.62, 1.25), shell(0.55, 1.95)], (side, bay) => (side === 3 && bay === 1 ? null : { ...skin, size: 0.58, vents: 0.07, accents: side > 3 && side < 7 ? 0.6 : 0.08 }));
    // The nozzle, rib by rib, with fire in its throat.
    for (let i = 0; i < 5; i++) f.tube(at(0, 0, 1.96 + i * 0.13), at(0, 0, 2.04 + i * 0.13), 0.485 - i * 0.012, 0.485 - i * 0.012, 24, i & 1 ? SOOT : STEEL);
    f.tube(at(0, 0, 2.55), at(0, 0, z), 0.42, wide + 0.02, 24, SOOT, { caps: false }); f.tube(at(0, 0, 2.5), at(0, 0, z), 0.2, wide - 0.01, 24, SOOT, { caps: false, inside: true });
    f.tube(at(0, 0, z - 0.005), at(0, 0, z), wide + 0.02, wide + 0.02, 24, STEEL, { caps: false });
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2, c = Math.cos(a), t = Math.sin(a); f.tube(at(c * 0.43, t * 0.43, 2.5), at(c * 0.375, t * 0.375, z), 0.018, 0.014, 5, STEEL); }
    f.tube(at(0, 0, 2.6), at(0, 0, 2.61), 0.24, 0.24, 20, EMBER);
    // Outer fin: down and out, swept, a red lamp on its tip.
    const root = [at(0.55, 0.12, -0.1), at(0.55, 0.12, 1.75)], tip = [at(1.05, -0.34, 0.95), at(1.05, -0.34, 1.95)], up = vec(s * 0.68, 0.73, 0).normalize(), down = up.clone().negate(), thick = (p: Vector3, k: number) => p.clone().addScaledVector(up, k);
    f.clad(thick(root[0], 0.05), thick(root[1], 0.05), thick(tip[1], 0.025), thick(tip[0], 0.025), up, { ...skin, size: 0.45, hatches: 0.15, bays: 0 });
    f.clad(thick(root[0], -0.05), thick(root[1], -0.05), thick(tip[1], -0.025), thick(tip[0], -0.025), down, { ...skin, size: 0.45, accents: 0.7, bays: 0 });
    f.face([thick(root[0], 0.05), thick(tip[0], 0.025), thick(tip[0], -0.025), thick(root[0], -0.05)], STEEL, vec(0, 0, -1)); f.face([thick(root[1], 0.05), thick(tip[1], 0.025), thick(tip[1], -0.025), thick(root[1], -0.05)], STEEL, vec(0, 0, 1));
    f.box(lerp3(tip[0], tip[1], 0.5), vec(0.09, 0.12, 1.14), OLIVE, 0.03);
    f.box(lerp3(tip[0], tip[1], 1.06), vec(0.06, 0.075, 0.09), RED, 0.012);
    f.box(at(0.05, 0.62, 1.55), vec(0.07, 0.045, 0.1), AMBER, 0.01);
    // Hoses from the hull to the barrel.
    for (const k of [0.3, 0.52]) f.tube(at(-0.95, -0.22, k * 2.6), at(-0.4, -0.2, k * 2.6 + 0.25), 0.045, 0.045, 8, SOOT);
  });
  return f.done();
}
