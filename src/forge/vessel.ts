import { Quaternion, Vector3 } from 'three';
import { Rng } from '../sim/rng';
import type { HullClass } from '../sim/space';
import { Forge, vec, type Cast, type Cladding, type Paint } from './kit';

/** One hull, or a length broken out of one. Built 1,000 units long, bow towards -Z, whatever its real size. */
export interface HullSpec { seed: number; cls: HullClass; /** Real length in u. */ length: number; /** Half its width, as a share of its length. */ girth: number; from: number; to: number; /** 0 flying, 1 long dead. */ wreck: number; /** Still flown, by people who mean you harm. */ hostile?: boolean; /** Where its working guns and reactor go, in u. */ mounts?: Mount[] }
export interface Mount { kind: 'gun' | 'core' | 'plate'; at: [number, number, number]; out: [number, number, number]; r: number }

const paint = (c: [number, number, number], metal = 0.15, rough = 0.62, layer = 6): Paint => ({ c, metal, rough, layer });
const lamp = (r: number, g: number, b: number): Paint => ({ c: [r, g, b], metal: 0, rough: 0.5, layer: 3, glow: 1 });
const FRAME = paint([0.045, 0.043, 0.041], 0.6, 0.65, 1), STEEL = paint([0.13, 0.128, 0.122], 0.8, 0.45, 1), SOOT = paint([0.03, 0.028, 0.027], 0.5, 0.7, 0), RIB = paint([0.1, 0.085, 0.072], 0.55, 0.65, 2);
const RED = lamp(0.9, 0.04, 0.015), AMBER = lamp(0.55, 0.2, 0.035), WINDOW = lamp(0.8, 0.52, 0.24), DRIVE = lamp(0.75, 0.3, 0.1), FIRE = lamp(0.4, 0.085, 0.014);
/** Main coat, second coat. Working colours, all of them tired. */
const COATS: [[number, number, number], [number, number, number]][] = [
  [[0.21, 0.205, 0.175], [0.1, 0.1, 0.082]], [[0.13, 0.14, 0.145], [0.24, 0.235, 0.215]], [[0.17, 0.085, 0.055], [0.19, 0.18, 0.16]], [[0.1, 0.12, 0.105], [0.2, 0.19, 0.15]],
  [[0.22, 0.17, 0.095], [0.09, 0.09, 0.088]], [[0.085, 0.1, 0.125], [0.19, 0.19, 0.185]], [[0.25, 0.245, 0.235], [0.16, 0.06, 0.04]], [[0.115, 0.11, 0.105], [0.2, 0.13, 0.07]],
];
/** Warpaint: soot, oxide and bare plate. */
const GRIM: typeof COATS = [[[0.106, 0.1, 0.096], [0.188, 0.062, 0.04]], [[0.15, 0.062, 0.043], [0.094, 0.09, 0.088]], [[0.075, 0.08, 0.088], [0.213, 0.106, 0.05]], [[0.125, 0.107, 0.088], [0.163, 0.053, 0.037]]];
const HULL_LAYERS = [6, 6, 2, 0, 3];

type Kind = 'prow' | 'hull' | 'guns' | 'tower' | 'neck' | 'crates' | 'tanks' | 'balls' | 'hangar' | 'drum' | 'ring' | 'hopper' | 'fins' | 'drive';
interface Block { kind: Kind; long: number; w: number; h: number }

/** What a sort of ship is made of, bow to stern. Every number is drawn from the seed, so two of a class are cousins, not copies. */
function plan(cls: HullClass, r: Rng): Block[] {
  const b = (kind: Kind, long: number, w: number, h: number): Block => ({ kind, long: long * r.range(0.75, 1.3), w: Math.min(1, w * r.range(0.86, 1.12)), h: Math.min(1, h * r.range(0.84, 1.14)) }), out: Block[] = [], times = (n: number, f: () => void) => { for (let i = 0; i < n; i++) f(); };
  const pick = <T,>(a: T[]) => a[r.int(a.length)];
  switch (cls) {
    case 'warship': out.push(b('prow', 1.6, 0.6, 0.55)); times(1 + r.int(2), () => { out.push(b('guns', 1.3, 0.78, 0.66)); if (r.next() < 0.5) out.push(b('neck', 0.3, 0.5, 0.42)); }); out.push(b('tower', 1.2, 0.9, 0.72)); out.push(b(pick(['guns', 'hangar', 'fins']), 1.1, 0.86, 0.66)); out.push(b('drive', 1, 0.8, 0.72)); break;
    case 'freighter': out.push(b('tower', 0.7, 0.55, 0.7)); times(3 + r.int(3), () => { out.push(b('crates', 1.2, 0.92, 0.8)); if (r.next() < 0.4) out.push(b('hull', 0.22, 0.6, 0.55)); }); out.push(b(pick(['fins', 'hull']), 0.6, 0.65, 0.6), b('drive', 0.9, 0.7, 0.75)); break;
    case 'tanker': { const k: Kind = pick(['tanks', 'balls']); out.push(b('prow', 0.7, 0.45, 0.5), b('tower', 0.5, 0.5, 0.7)); times(3 + r.int(3), () => out.push(b(k, 1.1, 0.95, 0.9))); out.push(b('hull', 0.5, 0.6, 0.6), b('drive', 0.8, 0.72, 0.7)); break; }
    case 'carrier': out.push(b('prow', 0.9, 0.85, 0.42)); times(2 + r.int(2), () => out.push(b('hangar', 1.5, 1, 0.5))); out.push(b('tower', 1, 1, 0.5), b(pick(['hangar', 'fins']), 1.1, 0.95, 0.5), b('drive', 0.9, 0.95, 0.48)); break;
    case 'liner': out.push(b('prow', 1, 0.5, 0.5), b('drum', 1.6, 0.6, 0.6), b('ring', 0.7, 0.42, 0.42), b('drum', 1.8, 0.64, 0.64)); if (r.next() < 0.5) out.push(b('ring', 0.7, 0.42, 0.42)); out.push(b('fins', 0.7, 0.42, 0.42), b('drive', 0.9, 0.6, 0.6)); break;
    case 'hauler': out.push(b('tower', 0.8, 0.8, 0.72)); times(2 + r.int(2), () => out.push(b('hopper', 1.7, 0.95, 0.7))); out.push(b('neck', 0.3, 0.55, 0.5), b('drive', 1, 0.85, 0.75)); break;
    case 'station': break;
  }
  return out;
}

/** The hull, and where its engines' flames start. */
export function vessel(s: HullSpec): { cast: Cast; marks: number[] } {
  const whole = new Rng(s.seed * 2654435 + 97), f = new Forge(s.seed * 31 + Math.round(s.from * 977) + 5), r = f.r, R = s.girth * 1000, unit = 1000 / s.length;
  const coats = s.hostile ? GRIM : COATS, [main, second] = coats[whole.int(coats.length)], coat = paint(main, 0.15, 0.6, HULL_LAYERS[whole.int(HULL_LAYERS.length)]), trim = paint(second, 0.15, 0.62, HULL_LAYERS[whole.int(HULL_LAYERS.length)]);
  const cutTop = whole.range(0.2, 0.5), cutLow = whole.range(0.15, 0.55), dead = s.wreck > 0;
  // Damage: ragged where it was torn in two, and a few great bites out of the sides.
  const bites = Array.from({ length: dead ? 2 + r.int(4) : 0 }, () => { const a = r.range(0, 6.28); return { p: vec(Math.cos(a) * R, Math.sin(a) * R * 0.8, r.range(-430, 430)), r: R * r.range(0.4, 1.05) }; });
  const torn = [s.from > 0 ? -500 : -1e6, s.to < 1 ? 500 : 1e6], w1 = r.range(0, 9), w2 = r.range(0, 9);
  const rough = (p: Vector3) => Math.sin(p.x * 0.031 + w1 + Math.sin(p.y * 0.04)) * 0.5 + Math.sin(p.y * 0.047 + w2) * 0.3 + Math.sin((p.x + p.z) * 0.083 + w1) * 0.2;
  const holeAt = (p: Vector3) => {
    let h = 0;
    for (const b of bites) h = Math.max(h, 1.5 - p.distanceTo(b.p) / b.r * (1 + rough(p) * 0.3) * 1.5);
    for (const t of torn) if (Math.abs(t) < 1e5) h = Math.max(h, 1.15 - Math.abs(p.z - t) / (R * (0.62 + 0.45 * rough(p))));
    return Math.max(0, Math.min(1, h + (rough(p.clone().multiplyScalar(2.3)) - 0.78) * 0.5));
  };
  const hole = dead ? holeAt : undefined, here = (p: Vector3) => !hole || hole(p) < 0.62;
  const plates = s.mounts ? Math.min(48, 22 + unit * 0.7) : Math.max(22, Math.min(78, 24 * unit)), skin: Cladding = { size: plates, lift: plates * 0.055, gap: plates * 0.045, bevel: plates * 0.035, paint: coat, under: FRAME, accent: trim, accents: whole.range(0.08, 0.25), vents: 0.06, hatches: 0.3, bays: 0.03, windows: dead ? 0.008 : 0.035, lamp: WINDOW, hole };
  const works: Cladding = { ...skin, size: plates * 0.56, vents: 0.18, bays: 0.28, windows: dead ? 0.025 : 0.24 };

  const ring = (z: number, w: number, h: number, y = 0) => { const a = w * (1 - cutTop), b = w * (1 - cutLow), t = h * (1 - cutTop * 0.9), l = h * (1 - cutLow * 0.8); return [vec(-a, y + h, z), vec(a, y + h, z), vec(w, y + t * 0.55, z), vec(w, y - l * 0.45, z), vec(b, y - h, z), vec(-b, y - h, z), vec(-w, y - l * 0.45, z), vec(-w, y + t * 0.55, z)]; };
  /** An armoured length of hull, with its bones inside wherever the skin is gone. */
  const shell = (z0: number, z1: number, w0: number, h0: number, w1b: number, h1: number, o = skin, y0 = 0, y1 = 0) => {
    const n = Math.max(1, Math.round((z1 - z0) / (plates * 2.6))), rings = Array.from({ length: n + 1 }, (_, i) => { const k = i / n; return ring(z0 + (z1 - z0) * k, w0 + (w1b - w0) * k, h0 + (h1 - h0) * k, y0 + (y1 - y0) * k); });
    f.loft(rings, (side) => (side === 2 || side === 6 ? works : o));
    for (const [g, out] of [[rings[0], -1], [rings[n], 1]] as const) {
      const c = g.reduce((a, p) => a.add(p), new Vector3()).divideScalar(8);
      if (!here(c)) continue;
      f.face(g, FRAME, vec(0, 0, out)); f.plate(g.map((p) => p.clone().lerp(c, 0.08)), vec(0, 0, out), skin.lift, skin.bevel, trim);
    }
    if (!dead) return;
    const beam = R * 0.024;
    for (let i = 0; i <= n * 2; i++) {
      const k = i / (n * 2), g = ring(z0 + (z1 - z0) * k, (w0 + (w1b - w0) * k) * 0.95, (h0 + (h1 - h0) * k) * 0.95, y0 + (y1 - y0) * k);
      for (let j = 0; j < 8; j++) { const m = g[j].clone().add(g[(j + 1) % 8]).multiplyScalar(0.5), d = holeAt(m); if (d > 0.1 && d < 0.98) f.tube(g[j], g[(j + 1) % 8], beam, beam, 4, RIB, { caps: false, flat: true }); }
      if (i < n * 2) { const q = ring(z0 + (z1 - z0) * (i + 1) / (n * 2), (w0 + (w1b - w0) * (i + 1) / (n * 2)) * 0.95, (h0 + (h1 - h0) * (i + 1) / (n * 2)) * 0.95); for (let j = 0; j < 8; j++) if (holeAt(g[j]) > 0.1 && r.next() < 0.8) f.tube(g[j], q[j], beam * 0.7, beam * 0.7, 4, RIB, { caps: false, flat: true }); }
    }
    // Decks, seen edge on through the holes.
    const long = (z1 - z0) / Math.ceil((z1 - z0) / (R * 0.5));
    for (let d = -1; d <= 1; d++) for (let z = z0; z < z1 - 1; z += long) {
      const k = (z + long / 2 - z0) / (z1 - z0), w = (w0 + (w1b - w0) * k) * 0.86, y = y0 + d * (h0 + (h1 - h0) * k) * 0.5, m = vec(0, y, z + long / 2);
      const bad = Math.max(holeAt(vec(w, y, m.z)), holeAt(vec(-w, y, m.z)), holeAt(m));
      if (bad < 0.12 || holeAt(m) > 0.95) continue;
      f.box(m, vec(w * 2 * r.range(0.7, 1), R * 0.018, long * r.range(0.75, 1)), RIB, 0);
      for (let i = 0; i < 3; i++) { const s = R * r.range(0.05, 0.16); f.box(vec(r.range(-0.8, 0.8) * w, y + s / 2, z + r.next() * long), vec(s * r.range(0.8, 2), s, s * r.range(0.8, 2)), r.next() < 0.3 ? trim : STEEL, s * 0.06); }
    }
  };
  /** A clad box: deckhouses, towers, machinery sheds. */
  const house = (c: Vector3, size: Vector3, o = skin) => {
    if (!here(c)) return;
    const h = size.clone().multiplyScalar(0.5), k = 0.86, g = (y: number, q: number) => [vec(c.x - h.x * q, y, c.z - h.z * q), vec(c.x + h.x * q, y, c.z - h.z * q), vec(c.x + h.x * q, y, c.z + h.z * q), vec(c.x - h.x * q, y, c.z + h.z * q)], up = Math.sign(size.y) || 1, lo = g(c.y - h.y, 1), hi = g(c.y + h.y, k);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; f.clad(lo[i], lo[j], hi[j], hi[i], lo[i].clone().add(lo[j]).multiplyScalar(0.5).sub(c).setY(0), { ...o, size: o.size * 0.62 }); }
    f.clad(hi[0], hi[1], hi[2], hi[3], vec(0, up, 0), { ...o, size: o.size * 0.7 });
  };
  const mast = (p: Vector3, tall: number, up = 1) => { if (!here(p)) return; const t = p.clone().add(vec(dead ? r.range(-0.2, 0.2) * tall : 0, up * tall, 0)); f.tube(p, t, tall * 0.02, tall * 0.008, 5, STEEL); for (let i = 1; i < 4; i++) f.box(p.clone().lerp(t, i / 4), vec(tall * 0.16 / i, tall * 0.012, tall * 0.03), STEEL, 0); if (!dead || r.next() < 0.4) f.box(t, vec(1, 1, 1).multiplyScalar(Math.max(1.6 * unit ** 0.5, tall * 0.02)), RED, 0); };
  const dish = (p: Vector3, a: number) => { if (!here(p)) return; f.tube(p, p.clone().add(vec(0, a, 0)), a * 0.1, a * 0.07, 6, STEEL); const q = new Quaternion().setFromAxisAngle(vec(r.next(), 0.3, r.next()).normalize(), r.range(0.3, 1.1)); f.at(p.clone().add(vec(0, a * 1.1, 0)), q, () => { let last = a * 0.12, z = 0; for (const k of [0.5, 0.8, 1]) { f.tube(vec(0, z, 0), vec(0, a * 0.4 * k * k, 0), last, a * k, 16, coat, { caps: false }); f.tube(vec(0, z, 0), vec(0, a * 0.4 * k * k, 0), last * 0.98, a * k * 0.98, 16, STEEL, { caps: false, inside: true }); last = a * k; z = a * 0.4 * k * k; } f.tube(vec(0, 0, 0), vec(0, a * 0.8, 0), a * 0.03, a * 0.02, 5, STEEL); }); };
  // On a ship that's still armed, only the guns that can hurt you look like guns.
  const turret = (p: Vector3, a: number, up: number) => { if (!here(p)) return; if (s.mounts) { house(p.clone().add(vec(0, a * 0.3 * up, 0)), vec(a * 1.9, a * 0.7 * up, a * 2.2), works); return; } const turn = new Quaternion().setFromAxisAngle(vec(0, 1, 0), dead ? r.range(0, 6.28) : up > 0 ? 0 : Math.PI), n = 2 + r.int(2); f.at(p, turn, () => { f.tube(vec(0, 0, 0), vec(0, a * 0.25 * up, 0), a * 0.8, a * 0.72, 18, STEEL); f.box(vec(0, a * 0.55 * up, a * 0.12), vec(a * 1.3, a * 0.6, a * 1.5), trim, a * 0.14); for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * a * 0.42, y = a * (0.55 + (dead ? r.range(-0.05, 0.2) : 0.05)) * up; f.tube(vec(x, a * 0.55 * up, -a * 0.5), vec(x, y, -a * 2.3), a * 0.1, a * 0.075, 8, SOOT); f.tube(vec(x, y, -a * 2.1), vec(x, y, -a * 2.35), a * 0.12, a * 0.12, 8, STEEL); } }); };
  const spine = (z0: number, z1: number, wide: number, y = 0) => f.truss(vec(0, y, z0), vec(0, y, z1), wide, STEEL, { bar: wide * 0.035, keep: here });
  const nozzle = (x: number, y: number, z: number, a: number) => {
    if (!here(vec(x, y, z))) return;
    f.tube(vec(x, y, z), vec(x, y, z + a * 0.5), a * 0.75, a * 0.7, 20, STEEL); for (let i = 0; i < 3; i++) f.tube(vec(x, y, z + a * (0.5 + i * 0.12)), vec(x, y, z + a * (0.57 + i * 0.12)), a * 0.78, a * 0.78, 20, i & 1 ? SOOT : STEEL);
    f.tube(vec(x, y, z + a * 0.8), vec(x, y, z + a * 1.9), a * 0.6, a, 24, SOOT, { caps: false }); f.tube(vec(x, y, z + a * 0.8), vec(x, y, z + a * 1.9), a * 0.35, a * 0.95, 24, SOOT, { caps: false, inside: true });
    for (let i = 0; i < 12; i++) { const k = (i / 12) * 6.283, c = Math.cos(k), t = Math.sin(k); f.tube(vec(x + c * a * 0.62, y + t * a * 0.62, z + a * 0.8), vec(x + c * a * 1.02, y + t * a * 1.02, z + a * 1.9), a * 0.035, a * 0.03, 4, STEEL, { caps: false, flat: true }); }
    if (!dead) { f.tube(vec(x, y, z + a * 0.95), vec(x, y, z + a * 0.96), a * 0.42, a * 0.42, 20, DRIVE); f.mark(vec(x, y, z + a * 1.7), a * 0.8); }
  };

  const finish = () => ({ cast: f.done(), marks: f.marks });
  if (s.cls === 'station') { station(); return finish(); }

  // Lay the plan out along the whole ship, then build only the blocks this length of it covers.
  const blocks = plan(s.cls, whole), total = blocks.reduce((n, b) => n + b.long, 0);
  let t = 0;
  blocks.forEach((b, i) => {
    const t0 = t / total, t1 = (t += b.long) / total, a = Math.max(t0, s.from), c = Math.min(t1, s.to);
    if (c - a < 0.004) return;
    const z0 = ((a - s.from) / (s.to - s.from) - 0.5) * 1000, z1 = ((c - s.from) / (s.to - s.from) - 0.5) * 1000, long = z1 - z0, mid = (z0 + z1) / 2, w = b.w * R * 0.92, h = b.h * R * 0.92, next = blocks[i + 1];
    switch (b.kind) {
      case 'prow': {
        const tip = whole.range(0.18, 0.6), low = whole.range(-0.3, 0.3) * h, k = (a - t0) / (t1 - t0), at = (x: number) => tip + (1 - tip) * Math.sqrt(x);
        const steps = 4; for (let j = 0; j < steps; j++) { const p = k + (1 - k) * j / steps, q = k + (1 - k) * (j + 1) / steps; shell(z0 + long * j / steps, z0 + long * (j + 1) / steps, w * at(p), h * at(p), w * at(q), h * at(q), skin, low * (1 - p), low * (1 - q)); }
        if (whole.next() < 0.6) mast(vec(0, h * 0.8, z1 - long * 0.3), R * 0.5);
        break;
      }
      case 'hull': case 'neck': shell(z0, z1, w, h, w, h, b.kind === 'neck' ? works : skin); break;
      case 'guns': {
        shell(z0, z1, w, h, next ? Math.min(w * 1.1, next.w * R * 0.92) : w, h);
        const n = Math.max(1, Math.round(long / (R * 0.95)));
        for (let j = 0; j < n; j++) { const z = z0 + long * (j + 0.5) / n, k = R * r.range(0.17, 0.24); turret(vec(0, h, z), k, 1); if (r.next() < 0.6) turret(vec(0, -h, z), k * 0.9, -1); for (const x of [-1, 1]) if (r.next() < 0.6) house(vec(x * w * 0.62, h * 0.86, z + long / n * 0.3), vec(w * 0.34, h * 0.4, long / n * 0.4), works); }
        break;
      }
      case 'tower': {
        shell(z0, z1, w, h, w, h);
        let y = h, sx = w * whole.range(0.5, 0.9), sz = long * whole.range(0.55, 0.85), x = s.cls === 'carrier' ? w * 0.6 : 0, z = mid;
        if (s.cls === 'carrier') sx *= 0.5;
        for (let j = 0, n = 2 + whole.int(3); j < n; j++) { const tall = R * whole.range(0.16, 0.34); house(vec(x, y + tall / 2, z), vec(sx * 1.6, tall, sz), { ...works, bays: 0.08, windows: dead ? 0.06 : 0.75 }); y += tall * 0.98; sx *= whole.range(0.6, 0.88); sz *= whole.range(0.55, 0.85); z += whole.range(-0.08, 0.08) * long; }
        mast(vec(x + sx * 0.2, y, z), R * whole.range(0.35, 0.8)); mast(vec(x - sx * 0.3, y, z + sz * 0.2), R * whole.range(0.2, 0.45)); dish(vec(x - sx * 0.2, y, z - sz * 0.25), R * 0.13);
        for (const q of [-1, 1]) if (whole.next() < 0.6) house(vec(q * w * 0.7, -h * 0.98, mid), vec(w * 0.4, -h * 0.4, long * 0.5), works);
        break;
      }
      case 'crates': {
        spine(z0, z1, R * 0.34);
        const rows = 3 + whole.int(2), size = vec((w * 2 - R * 0.4) / 2 * 0.94, h * 2 / rows * 0.92, 0), n = Math.max(2, Math.round(long / (R * 0.75))), dz = long / n;
        f.box(vec(0, 0, z0 + R * 0.03), vec(w * 1.9, h * 1.9, R * 0.05), RIB, R * 0.01);
        for (let j = 0; j < n; j++) for (let q = 0; q < rows; q++) for (const x of [-1, 1]) {
          const c = vec(x * (R * 0.2 + size.x / 2), (q - (rows - 1) / 2) * h * 2 / rows, z0 + dz * (j + 0.5));
          if (r.next() < (dead ? 0.36 : 0.08) || !here(c)) continue;
          const col = COATS[r.int(COATS.length)][r.int(2)], p = paint(col, 0.1, 0.65, r.next() < 0.3 ? 2 : 6), turn = dead && r.next() < 0.15 ? new Quaternion().setFromAxisAngle(vec(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)).normalize(), r.range(0.05, 0.3)) : null;
          f.at(c, turn, () => { f.box(vec(0, 0, 0), vec(size.x, size.y, dz * 0.9), p, size.y * 0.04); for (let e = 0; e < 4; e++) f.box(vec(x * size.x / 2, 0, (e - 1.5) * dz * 0.2), vec(size.y * 0.06, size.y * 0.9, dz * 0.03), STEEL, 0); f.box(vec(0, size.y * 0.5, 0), vec(size.x * 0.96, size.y * 0.03, dz * 0.84), { ...p, c: [p.c[0] * 0.8, p.c[1] * 0.8, p.c[2] * 0.8] }, 0); });
        }
        break;
      }
      case 'tanks': case 'balls': {
        spine(z0, z1, R * 0.3);
        const n = b.kind === 'tanks' ? 3 + whole.int(3) : Math.max(1, Math.round(long / (R * 1.1))), pale = whole.next() < 0.5 ? coat : trim;
        if (b.kind === 'tanks') { const rr = Math.min(w, h) * (n === 3 ? 0.46 : n === 4 ? 0.42 : 0.36); for (let j = 0; j < n; j++) { const k = (j / n) * 6.283 + 0.5, c = vec(Math.cos(k) * (w - rr), Math.sin(k) * (h - rr), mid); if (here(c) && r.next() > (dead ? 0.2 : 0)) f.tank(vec(c.x, c.y, z0 + rr * 0.6), vec(c.x, c.y, z1 - rr * 0.6), rr, pale, STEEL, 20); } }
        else for (let j = 0; j < n; j++) for (const x of [-1, 1]) { const rr = Math.min(w * 0.5, h * 0.9, long / n * 0.46), c = vec(x * (w - rr) * 1.02, 0, z0 + long * (j + 0.5) / n); if (!here(c) || r.next() < (dead ? 0.15 : 0)) continue; f.tank(c.clone().add(vec(0, 0, -rr * 0.35)), c.clone().add(vec(0, 0, rr * 0.35)), rr, pale, STEEL, 24); f.tube(c.clone().add(vec(0, 0, -rr * 0.08)), c.clone().add(vec(0, 0, rr * 0.08)), rr * 1.08, rr * 1.08, 24, trim); }
        for (let j = 0; j <= 3; j++) { const z = z0 + long * j / 3, c = vec(0, 0, z); if (here(c)) { f.box(c, vec(w * 1.5, R * 0.06, R * 0.06), RIB, 0); f.box(c, vec(R * 0.06, h * 1.5, R * 0.06), RIB, 0); } }
        f.tube(vec(R * 0.2, h * 0.3, z0), vec(R * 0.2, h * 0.3, z1), R * 0.035, R * 0.035, 8, STEEL, { caps: false });
        break;
      }
      case 'hangar': {
        shell(z0, z1, w, h, w, h);
        // Mouths along the sides, lit from inside if anyone is home.
        const n = Math.max(1, Math.round(long / (R * 0.8)));
        for (let j = 0; j < n; j++) for (const x of [-1, 1]) { const c = vec(x * w * 1.005, 0, z0 + long * (j + 0.5) / n), dz = long / n * 0.66, tall = h * 0.62; if (!here(c)) continue; f.box(c, vec(w * 0.05, tall, dz), SOOT, 0); for (const e of [-1, 1]) { f.box(c.clone().add(vec(x * w * 0.03, e * tall * 0.56, 0)), vec(w * 0.1, tall * 0.13, dz * 1.12), trim, tall * 0.02); f.box(c.clone().add(vec(x * w * 0.03, 0, e * dz * 0.54)), vec(w * 0.1, tall * 1.1, dz * 0.08), trim, tall * 0.02); } if (!dead || r.next() < 0.12) f.box(c.clone().add(vec(x * w * 0.028, tall * 0.42, 0)), vec(w * 0.02, tall * 0.035, dz * 0.9), AMBER, 0); }
        // A landing strip on top.
        if (here(vec(0, h, mid))) { f.box(vec(-w * 0.2, h * 1.02, mid), vec(w * 0.62, h * 0.05, long * 0.94), SOOT, h * 0.015); for (let j = 0; j < 8; j++) for (const x of [-0.29, 0.29]) if (!dead || r.next() < 0.1) f.box(vec(w * (x - 0.2), h * 1.05, z0 + long * (j + 0.5) / 8), vec(R * 0.012, R * 0.012, R * 0.03), AMBER, 0); }
        break;
      }
      case 'drum': {
        const n = 14, rings: Vector3[][] = [], m = Math.max(2, Math.round(long / (plates * 2)));
        for (let j = 0; j <= m; j++) { const bulge = j === 0 || j === m ? 0.86 : 1; rings.push(Array.from({ length: n }, (_, k) => { const q = (k / n) * 6.283; return vec(Math.cos(q) * w * bulge, Math.sin(q) * h * bulge, z0 + long * j / m); })); }
        f.loft(rings, (_side, bay) => (bay % 2 ? { ...works, bays: 0.05, vents: 0.04, windows: dead ? 0.05 : 0.8 } : skin));
        if (here(vec(0, 0, z0))) f.face(rings[0], FRAME, vec(0, 0, -1)); if (here(vec(0, 0, z1))) f.face(rings[m], FRAME, vec(0, 0, 1));
        break;
      }
      case 'ring': {
        shell(z0, z1, w, h, w, h);
        wheel(mid, R * 0.93, Math.min(R * 0.17, long * 0.42), 18, 4 + whole.int(3), R * 0.35);
        break;
      }
      case 'hopper': {
        // An open trough of ore between two ribbed walls.
        const wall = R * 0.09, dz = Math.max(R * 0.28, 24);
        for (const x of [-1, 1]) { const o = vec(x, 0, 0); f.clad(vec(x * w, -h * 0.5, z0), vec(x * w, -h * 0.5, z1), vec(x * w, h, z1), vec(x * w, h, z0), o, skin); f.clad(vec(x * (w - wall), -h * 0.5, z0), vec(x * (w - wall), -h * 0.5, z1), vec(x * (w - wall), h, z1), vec(x * (w - wall), h, z0), vec(-x, 0, 0), { ...skin, paint: RIB, accents: 0 }); f.clad(vec(x * w, -h * 0.5, z0), vec(x * w, -h * 0.5, z1), vec(x * w * 0.55, -h, z1), vec(x * w * 0.55, -h, z0), vec(x, -1, 0), skin); if (here(vec(x * w, h, mid))) f.box(vec(x * (w - wall / 2), h, mid), vec(wall * 1.5, wall * 0.5, long), trim, wall * 0.1); for (let z = z0 + dz / 2; z < z1; z += dz) if (here(vec(x * w, 0, z))) f.box(vec(x * w * 1.03, h * 0.22, z), vec(R * 0.08, h * 1.5, R * 0.06), STEEL, R * 0.012); }
        f.clad(vec(-w * 0.55, -h, z0), vec(w * 0.55, -h, z0), vec(w * 0.55, -h, z1), vec(-w * 0.55, -h, z1), vec(0, -1, 0), works);
        f.clad(vec(-w, -h * 0.3, z0), vec(w, -h * 0.3, z0), vec(w, -h * 0.3, z1), vec(-w, -h * 0.3, z1), vec(0, 1, 0), { ...skin, paint: RIB, accents: 0 });
        const ore = paint([0.09, 0.078, 0.066], 0, 0.95, 7);
        for (let j = 0, k = Math.round(long / (R * 0.12)); j < k; j++) { const a2 = R * r.range(0.08, 0.26); f.at(vec(r.range(-0.8, 0.8) * w, -h * 0.25 + r.range(0, 0.35) * h, r.range(z0 + a2, z1 - a2)), new Quaternion().setFromAxisAngle(vec(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)).normalize(), r.range(0, 3)), () => f.box(new Vector3(), vec(a2 * r.range(0.7, 1.5), a2, a2 * r.range(0.7, 1.4)), ore, a2 * 0.24)); }
        if (whole.next() < 0.75) { const z = mid + whole.range(-0.25, 0.25) * long; for (const x of [-1, 1]) f.truss(vec(x * w, h, z), vec(x * w, R * 1.02, z), R * 0.1, trim); f.truss(vec(-w, R * 1.02, z), vec(w, R * 1.02, z), R * 0.12, trim); f.box(vec(w * 0.3, R * 0.9, z), vec(R * 0.16, R * 0.18, R * 0.16), STEEL); }
        break;
      }
      case 'fins': {
        shell(z0, z1, w * 0.8, h * 0.8, w * 0.8, h * 0.8, works);
        // Radiators: thin panels on booms, the first thing to go.
        const n = 2 + whole.int(3), reach = R * 0.98;
        for (let j = 0; j < n; j++) { const k = (j / n) * 6.283 + (n === 2 ? 0 : 0.6), d = vec(Math.cos(k), Math.sin(k), 0), a0 = Math.min(w, h) * 0.7, side = vec(-d.y, d.x, 0); for (let e = 0; e < 3; e++) { const za = z0 + long * (e + 0.08) / 3, zb = z0 + long * (e + 0.92) / 3, p = d.clone().multiplyScalar(reach).setZ((za + zb) / 2); if (dead && (r.next() < 0.4 || !here(p))) continue; const q = [d.clone().multiplyScalar(a0).setZ(za), d.clone().multiplyScalar(reach).setZ(za), d.clone().multiplyScalar(reach).setZ(zb), d.clone().multiplyScalar(a0).setZ(zb)]; for (const o of [-1, 1]) f.clad(...(q.map((v) => v.clone().addScaledVector(side, o * R * 0.012)) as [Vector3, Vector3, Vector3, Vector3]), side.clone().multiplyScalar(o), { ...skin, size: plates * 0.8, paint: STEEL, accents: 0, vents: 0.55, bays: 0, windows: 0, hatches: 0 }); } f.tube(d.clone().multiplyScalar(a0 * 0.9).setZ(mid), d.clone().multiplyScalar(reach * 1.01).setZ(mid), R * 0.03, R * 0.018, 6, STEEL); }
        break;
      }
      case 'drive': {
        const back = Math.min(long * 0.46, R * 0.85), z = z1 - back;
        shell(z0, z, w, h, w * 0.9, h * 0.9);
        const k = [1, 2, 3, 4, 5, 6][whole.int(6)], a1 = Math.min(w, h) * (k === 1 ? 0.62 : k === 2 ? 0.46 : k < 5 ? 0.38 : 0.29), scale = Math.min(a1, back / 1.9);
        for (let j = 0; j < k; j++) { const q = (j / k) * 6.283 + (k === 2 ? 0 : 0.785), far = k === 1 ? 0 : 1; nozzle(Math.cos(q) * (w * 0.9 - a1) * far, Math.sin(q) * (h * 0.9 - a1) * far * (k === 2 ? 0 : 1), z, scale); }
        for (const x of [-1, 1]) house(vec(x * w * 0.75, h * 0.72, (z0 + z) / 2), vec(w * 0.4, h * 0.45, (z - z0) * 0.6), works);
        break;
      }
    }
  });
  // Barbettes, armour frames and the reactor, reaching from the middle of the ship to where each one stands.
  for (const m of s.mounts ?? []) {
    const p = vec(...m.at).multiplyScalar(unit), o = vec(...m.out).normalize(), a = m.r * unit, side = vec(0, 0, 1).cross(o).normalize(), deep = Math.max(a * 1.2, p.clone().setZ(0).length() * 0.62), foot = p.clone().addScaledVector(o, -deep);
    if (m.kind === 'plate') { f.tube(foot, p.clone().addScaledVector(o, -a * 0.3), a * 0.5, a * 0.36, 8, STEEL); continue; }
    if (m.kind === 'gun') { const top = p.clone().addScaledVector(o, -a * 0.42); f.tube(foot, top, a * 2, a * 0.95, 20, coat); for (const k of [0.25, 0.55, 0.85]) { const q = foot.clone().lerp(top, k); f.tube(q, q.clone().addScaledVector(o, a * 0.12), a * 2.04 - a * 1.03 * k, a * 2.04 - a * 1.03 * k, 20, k > 0.5 && k < 0.6 ? trim : STEEL); } for (let i = 0; i < 4; i++) { const k = i * 1.571 + 0.785; f.box(top.clone().addScaledVector(side, Math.cos(k) * a * 0.86).add(vec(0, 0, Math.sin(k) * a * 0.86)), vec(a * 0.09, a * 0.09, a * 0.09), RED, 0); } continue; }
    // The reactor: a ribbed drum with its fire showing between the ribs.
    const q = (k: number) => p.clone().addScaledVector(o, a * k);
    f.tube(foot, q(-0.75), a * 1.9, a * 1.7, 28, coat); f.tube(q(-0.75), q(-0.6), a * 1.75, a * 1.7, 28, trim);
    f.tube(q(-0.6), q(0.42), a * 0.92, a * 0.8, 24, FIRE, { caps: false }); f.tube(q(0.42), q(0.62), a * 0.95, a * 0.5, 24, STEEL); f.tube(q(0.62), q(0.7), a * 0.2, a * 0.2, 16, FIRE);
    for (let i = 0; i < 14; i++) { const k = (i / 14) * 6.283, d = side.clone().multiplyScalar(Math.cos(k)).add(vec(0, 0, Math.sin(k))); f.tube(q(-0.62).addScaledVector(d, a * 1.18), q(0.46).addScaledVector(d, a * 0.9), a * 0.1, a * 0.085, 6, i % 2 ? SOOT : STEEL); }
    for (const k of [-0.3, 0.05]) f.tube(q(k), q(k + 0.08), a * 1.1 - a * 0.1 * (k + 0.3), a * 1.1 - a * 0.1 * (k + 0.3), 28, SOOT);
  }
  // Long torn beams reaching out of a broken end.
  for (const [z, o] of [[torn[0], -1], [torn[1], 1]] as const) if (Math.abs(z) < 1e5) for (let i = 0; i < 16; i++) { const k = r.range(0, 6.28), a = R * r.range(0.25, 0.72), p = vec(Math.cos(k) * a, Math.sin(k) * a * 0.8, z - o * R * r.range(0.5, 1.1)), q = p.clone().add(vec(r.range(-0.12, 0.12) * R, r.range(-0.12, 0.12) * R, o * R * r.range(0.4, 1))), e = q.clone().add(vec(r.range(-0.3, 0.3) * R, r.range(-0.3, 0.3) * R, o * R * r.range(0.05, 0.3))); f.tube(p, q, R * 0.022, R * 0.018, 5, RIB, { caps: false, flat: true }); f.tube(q, e, R * 0.018, R * 0.01, 5, RIB, { flat: true }); }
  return finish();

  /** A turning ring on spokes. */
  function wheel(z: number, big: number, small: number, n: number, spokes: number, hub: number) {
    const rings = Array.from({ length: n + 1 }, (_, i) => { const k = (i / n) * 6.283, c = Math.cos(k), t2 = Math.sin(k), at = (rr: number, zz: number) => vec(c * rr, t2 * rr, z + zz); return [at(big, -small * 0.6), at(big, small * 0.6), at(big - small * 0.5, small), at(big - small * 1.3, small * 0.7), at(big - small * 1.3, -small * 0.7), at(big - small * 0.5, -small)]; });
    f.loft(rings, (side) => (side === 0 ? skin : { ...works, bays: 0.06, windows: dead ? 0.05 : 0.7 }));
    for (let i = 0; i < spokes; i++) { const k = (i / spokes) * 6.283 + 0.3, d = vec(Math.cos(k), Math.sin(k), 0); f.truss(d.clone().multiplyScalar(hub).setZ(z), d.clone().multiplyScalar(big - small * 1.2).setZ(z), small * 0.7, STEEL, { keep: here }); f.tube(d.clone().multiplyScalar(hub).setZ(z), d.clone().multiplyScalar(big - small * 1.2).setZ(z), small * 0.16, small * 0.16, 8, coat); }
  }

  /** A port in the middle of nowhere: a tall hub, one or two rings, arms with docks and tank farms. The ring is what you hit; see `ballsOf`. */
  function station() {
    const rings2 = whole.next() < 0.45, far = 420, tube = 52, hub = 62;
    for (let i = 0; i < 7; i++) { const z = -330 + i * 95, w = hub * whole.range(0.6, 1.15); if (i % 2) shell(z, z + 95, w * 0.7, w * 0.7, w * 0.7, w * 0.7, works); else shell(z, z + 95, w, w, w * whole.range(0.8, 1.1), w); }
    wheel(rings2 ? -90 : 0, far, tube, 30, 5 + whole.int(3), hub * 0.8);
    if (rings2) wheel(120, far * 0.6, tube * 0.7, 22, 4, hub * 0.8);
    for (const o of [-1, 1]) { mast(vec(0, 0, o * 340), 150 * o * 0 + 150, 1); f.truss(vec(0, 0, o * 335), vec(0, 0, o * 470), 34, STEEL, { keep: here }); }
    for (let i = 0; i < 4; i++) { const k = (i / 4) * 6.283 + 0.4, z = 230 + whole.range(-20, 30), d = vec(Math.cos(k), Math.sin(k), 0), end = d.clone().multiplyScalar(190).setZ(z); if (!here(end) && dead) continue; f.truss(d.clone().multiplyScalar(40).setZ(z), end, 24, STEEL); f.tank(end.clone().add(vec(0, 0, -45)), end.clone().add(vec(0, 0, 45)), 30, i & 1 ? trim : coat, STEEL, 18); }
    for (let i = 0; i < 24; i++) if (!dead || r.next() < 0.35) { const k = (i / 24) * 6.283, z = rings2 ? -90 : 0; f.box(vec(Math.cos(k) * (far + 4), Math.sin(k) * (far + 4), z), vec(5, 5, 5), i % 3 ? AMBER : RED, 0); }
  }
}

/** An old mine clinging to a cliff: decks and towers on brackets, tanks, booms, a few lamps still lit. Y is out of the rock, X is up it. About 200 units tall. */
export function minehead(seed: number): Cast {
  const f = new Forge(seed * 77 + 13), r = f.r, coat = paint(COATS[r.int(COATS.length)][0], 0.2, 0.65, 2), up = vec(1, 0, 0);
  const skin: Cladding = { size: 9, lift: 0.6, gap: 0.5, bevel: 0.35, paint: coat, under: FRAME, accent: RIB, accents: 0.3, vents: 0.12, hatches: 0.35, bays: 0.12, windows: 0.12, lamp: WINDOW };
  const house = (c: Vector3, s: Vector3) => { const h = s.clone().multiplyScalar(0.5), p = (x: number, y: number, z: number) => vec(c.x + x * h.x, c.y + y * h.y, c.z + z * h.z); f.clad(p(-1, 1, -1), p(1, 1, -1), p(1, 1, 1), p(-1, 1, 1), vec(0, 1, 0), skin); for (const e of [-1, 1]) { f.clad(p(e, -1, -1), p(e, 1, -1), p(e, 1, 1), p(e, -1, 1), vec(e, 0, 0), skin); f.clad(p(-1, -1, e), p(1, -1, e), p(1, 1, e), p(-1, 1, e), vec(0, 0, e), skin); } };
  const light = (p: Vector3) => f.box(p, vec(1.5, 1.5, 1.5), r.next() < 0.6 ? RED : AMBER, 0);
  // Legs driven into the rock, then storeys hung on them.
  const floors = 4 + r.int(3), wide = r.range(46, 80);
  for (const z of [-0.5, 0.5]) for (const y of [10, 34]) f.truss(vec(-95, y, z * wide * 0.8), vec(95, y, z * wide * 0.8), 6, STEEL, { bar: 0.45 });
  for (let i = 0; i < floors; i++) {
    const x = -80 + 160 * i / (floors - 1) + r.range(-6, 6), out = r.range(36, 70), w = wide * r.range(0.8, 1.5), z = r.range(-0.25, 0.25) * wide;
    f.box(vec(x, out / 2 - 6, z), vec(1.6, out + 12, w), RIB, 0.2);
    for (const e of [-1, 1]) { f.truss(vec(x - 3, -12, z + e * w * 0.45), vec(x - 3, out, z + e * w * 0.45), 4.5, STEEL, { bar: 0.35 }); f.tube(vec(x - 26, -8, z + e * w * 0.4), vec(x - 4, out * 0.85, z + e * w * 0.4), 0.9, 0.9, 5, STEEL); }
    for (let k = 0; k <= 10; k++) f.tube(vec(x, out, z + (k / 10 - 0.5) * w), vec(x + 4, out, z + (k / 10 - 0.5) * w), 0.18, 0.18, 4, STEEL, { flat: true }); f.tube(vec(x + 4, out, z - w / 2), vec(x + 4, out, z + w / 2), 0.2, 0.2, 4, STEEL, { flat: true });
    for (let k = 0, n = 2 + r.int(3); k < n; k++) {
      const tall = r.range(12, 30), dz = w / n * 0.8, c = vec(x + tall / 2, r.range(8, out - 12), z + ((k + 0.5) / n - 0.5) * w);
      if (r.next() < 0.45) for (let j = 0, m = 1 + r.int(3); j < m; j++) { const rr = Math.min(6.5, dz / m / 2.2); f.tank(vec(x + 3, c.y, c.z + (j - (m - 1) / 2) * rr * 2.2), vec(x + 3 + tall, c.y, c.z + (j - (m - 1) / 2) * rr * 2.2), rr, r.next() < 0.5 ? coat : STEEL, RIB, 16); }
      else { house(c, vec(tall, r.range(12, 24), dz)); if (r.next() < 0.7) light(c.clone().add(vec(tall / 2 + 1, 5, 0))); }
    }
    light(vec(x + 1.5, out + 1, z + w / 2)); if (r.next() < 0.6) light(vec(x + 1.5, out + 1, z - w / 2));
  }
  // A drill tower up the top, and booms swung out over the drop.
  f.truss(vec(80, 20, 0), vec(80 + r.range(40, 70), 20, 0), 11, coat, { bar: 0.6 }); light(vec(150, 20, 0));
  for (let i = 0, n = 2 + r.int(2); i < n; i++) { const x = r.range(-50, 90), z = r.range(-0.5, 0.5) * wide, e = vec(x + r.range(-6, 20), r.range(80, 130), z + r.range(-40, 40)); f.truss(vec(x, 20, z), e, 5.5, coat, { bar: 0.4 }); f.tube(e, e.clone().addScaledVector(up, -r.range(20, 46)), 0.25, 0.25, 4, SOOT, { flat: true }); f.box(e, vec(5, 6, 6), STEEL); light(e.clone().add(vec(3.5, 0, 0))); }
  for (let i = 0; i < 9; i++) { const z = r.range(-0.7, 0.7) * wide, y = r.range(6, 30), a = r.range(-90, 0); f.tube(vec(a, y, z), vec(a + r.range(40, 110), y, z), r.range(0.6, 1.6), r.range(0.6, 1.6), 8, r.next() < 0.5 ? STEEL : RIB); }
  return f.done();
}

/** Loose wreckage: torn plate, bent girders, crates, tanks and lengths of pipe, all in one casting. */
export function litter(seed: number, items: { pos: [number, number, number]; quat: [number, number, number, number]; size: number }[]): Cast {
  const f = new Forge(seed * 53 + 7), r = f.r;
  for (const it of items) f.at(new Vector3(...it.pos), new Quaternion(...it.quat), () => {
    const c = paint(COATS[r.int(COATS.length)][r.int(2)], 0.2, 0.65, HULL_LAYERS[r.int(5)]), k = r.next(), s = it.size, skin: Cladding = { size: s * 0.7, lift: s * 0.04, gap: s * 0.03, bevel: s * 0.02, paint: c, under: FRAME, accents: 0.2, accent: STEEL, vents: 0.1, hatches: 0.3, bays: 0.05 };
    if (k < 0.4) {
      // A sheet of hull with its ribs still on, bent once across the middle.
      const bend = r.range(-0.5, 0.5) * s, w = s * r.range(0.6, 1), p = (x: number, z: number) => vec(x * w, x * x * bend * 0.5 + z * bend * 0.2, z * s);
      for (const [a, b] of [[-1, 0], [0, 1]]) { f.clad(p(a, -1), p(b, -1), p(b, r.range(0.6, 1.1)), p(a, r.range(0.6, 1.1)), vec(0, 1, 0), skin); f.face([p(a, -1), p(b, -1), p(b, 0.7), p(a, 0.7)], FRAME, vec(0, -1, 0)); }
      for (let i = 0; i < 4; i++) { const z = -0.9 + i * 0.5; f.tube(p(-1, z).add(vec(0, -s * 0.08, 0)), p(r.range(0.3, 1.2), z).add(vec(0, -s * 0.08, 0)), s * 0.04, s * 0.04, 4, RIB, { flat: true }); }
    } else if (k < 0.62) { const e = vec(r.range(-0.4, 0.4) * s, r.range(-0.3, 0.3) * s, s); f.truss(vec(0, 0, -s), vec(0, 0, 0), s * 0.26, STEEL); f.truss(vec(0, 0, 0), e, s * 0.26, STEEL); }
    else if (k < 0.8) { f.box(vec(0, 0, 0), vec(s * 0.8, s * 0.75, s * 1.8), c, s * 0.04); for (let i = 0; i < 6; i++) f.box(vec(0, 0, (i - 2.5) * s * 0.3), vec(s * 0.84, s * 0.79, s * 0.04), STEEL, 0); }
    else if (k < 0.92) f.tank(vec(0, 0, -s * 0.6), vec(0, 0, s * 0.6), s * 0.5, c, STEEL, 16);
    else for (let i = 0; i < 4; i++) f.tube(vec(i * s * 0.2 - s * 0.3, r.range(-0.1, 0.1) * s, -s), vec(i * s * 0.2 - s * 0.3 + r.range(-0.2, 0.2) * s, 0, s * r.range(0.4, 1)), s * 0.08, s * 0.08, 8, STEEL, { caps: false });
  });
  return f.done();
}
