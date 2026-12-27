import { Quaternion, Vector3 } from 'three';
import { MAKER_PROFILES, makerFromSeed } from '../sim/arsenal';
import type { Rng } from '../sim/rng';
import type { Capital, EnemyType, MakerId } from '../sim/types';
import { Forge, lerp3, vec, type Cladding, type Paint } from './kit';
import { vessel, type Mount } from './vessel';

/** One enemy, decided by its kind and one number. */
export interface Foe { type: EnemyType; look: number; capital: Capital | null; mounts: Mount[] }

const paint = (c: [number, number, number], metal = 0.25, rough = 0.6, layer = 6): Paint => ({ c, metal, rough, layer });
const lamp = (r: number, g: number, b: number): Paint => ({ c: [r, g, b], metal: 0, rough: 0.5, layer: 3, glow: 1 });
const FRAME = paint([0.04, 0.038, 0.037], 0.6, 0.62, 1), STEEL = paint([0.13, 0.127, 0.12], 0.85, 0.42, 1), SOOT = paint([0.03, 0.028, 0.027], 0.7, 0.55, 0), GLASS = paint([0.02, 0.008, 0.007], 0.2, 0.08, 3);
const RED = lamp(1, 0.05, 0.02), EMBER = lamp(0.75, 0.22, 0.04), COLD = lamp(0.12, 0.42, 0.65), VIOLET = lamp(0.42, 0.24, 0.85);
/** Grounded industrial liveries by role: weathered oxide, cold gunmetal, muted ochre, pale ceramic — readable without neon. */
type SmallRole = 'raider' | 'lancer' | 'sapper' | 'warden' | 'interceptor' | 'gunship';
const ROLE_COATS: Record<SmallRole, { coats: [number, number, number][]; accents: [number, number, number][] }> = {
  raider: { coats: [[0.24, 0.095, 0.072], [0.19, 0.105, 0.082], [0.15, 0.148, 0.144]], accents: [[0.30, 0.285, 0.255], [0.28, 0.14, 0.07], [0.24, 0.09, 0.06]] },
  lancer: { coats: [[0.11, 0.135, 0.175], [0.13, 0.148, 0.185], [0.14, 0.145, 0.165]], accents: [[0.24, 0.23, 0.29], [0.24, 0.26, 0.28], [0.16, 0.19, 0.23]] },
  sapper: { coats: [[0.22, 0.175, 0.095], [0.18, 0.15, 0.095], [0.13, 0.128, 0.122]], accents: [[0.27, 0.21, 0.09], [0.14, 0.18, 0.16], [0.26, 0.25, 0.22]] },
  warden: { coats: [[0.22, 0.24, 0.25], [0.18, 0.21, 0.22], [0.23, 0.235, 0.22]], accents: [[0.14, 0.22, 0.26], [0.27, 0.28, 0.28], [0.16, 0.19, 0.22]] },
  interceptor: { coats: [[0.12, 0.14, 0.17], [0.22, 0.11, 0.08], [0.17, 0.18, 0.19]], accents: [[0.28, 0.27, 0.24], [0.16, 0.24, 0.28], [0.30, 0.16, 0.07]] },
  gunship: { coats: [[0.18, 0.15, 0.11], [0.14, 0.15, 0.16], [0.22, 0.10, 0.08]], accents: [[0.28, 0.20, 0.08], [0.15, 0.22, 0.26], [0.26, 0.25, 0.23]] },
};
const SCRAPS: [number, number, number][] = [[0.34, 0.32, 0.28], [0.30, 0.10, 0.06], [0.30, 0.22, 0.08], [0.14, 0.22, 0.26], [0.10, 0.10, 0.11]];

/** Corners of a hull going round: eight of them, chamfered by `cut` at the top and `low` below. */
const ring = (z: number, w: number, h: number, y = 0, cut = 0.45, low = 0.4, x = 0) => [vec(x - w * (1 - cut), y + h, z), vec(x + w * (1 - cut), y + h, z), vec(x + w, y + h * (1 - cut), z), vec(x + w, y - h * (1 - low), z), vec(x + w * (1 - low), y - h, z), vec(x - w * (1 - low), y - h, z), vec(x - w, y - h * (1 - low), z), vec(x - w, y + h * (1 - cut), z)];

/** What every one of them is put together from — styled by one of 4 NMS-like industrial Manufacturer Languages. */
class Hunter extends Forge {
  readonly skin: Cladding;
  readonly maker: MakerId;
  readonly strobe: Paint;
  constructor(seed: number, size: number, role: SmallRole) {
    super(seed);
    const r = this.r, pal = ROLE_COATS[role], mk = MAKER_PROFILES[makerFromSeed(seed)];
    this.maker = mk.id;
    this.strobe = lamp(mk.lamp[0], mk.lamp[1], mk.lamp[2]);
    // Blend role readability with the manufacturer's distinct industrial palette!
    const roleCoat = pal.coats[r.int(pal.coats.length)], roleAcc = pal.accents[r.int(pal.accents.length)];
    const blend = (a: [number, number, number], b: [number, number, number], k: number): [number, number, number] => [a[0] * (1 - k) + b[0] * k, a[1] * (1 - k) + b[1] * k, a[2] * (1 - k) + b[2] * k];
    const coat = blend(roleCoat, mk.coat, 0.55), acc = blend(roleAcc, mk.accent, 0.55);
    const layers = mk.id === 'vanguard' ? [0, 1, 2, 0, 2] : mk.id === 'kestrel' ? [6, 5, 6, 1, 6] : mk.id === 'aegis' ? [2, 0, 2, 1, 2] : [6, 5, 0, 6, 5];
    const metal = mk.id === 'vanguard' ? 0.52 : mk.id === 'aegis' ? 0.42 : 0.26;
    const rough = mk.id === 'vanguard' ? 0.42 : mk.id === 'corsair' ? 0.66 : 0.54;
    this.skin = { size, lift: size * 0.045, gap: size * 0.032, bevel: size * 0.028, paint: paint(coat, metal, rough, layers[r.int(5)]), under: FRAME, accent: paint(acc, metal * 0.8, rough, layers[r.int(5)]), accents: r.range(0.18, 0.36), vents: mk.id === 'aegis' ? 0.16 : 0.08, hatches: 0.3, bays: 0.07 };
  }
  /** Manufacturer-specific socket hardware bolted onto any hull. */
  makerGreebles(w: number, h: number, z0: number, z1: number) {
    if (this.maker === 'vanguard') {
      this.both((s) => this.blade(vec(s * w * 0.72, -h * 0.65, z0), vec(s * w * 0.72, -h * 0.65, z1 * 0.65), vec(s * (w + 1.1), -h * 0.9, z0 + 1.2), vec(s * (w + 0.9), -h * 0.9, z1 * 0.8), 0.1));
    } else if (this.maker === 'kestrel') {
      this.both((s) => this.truss(vec(s * (w + 0.35), 0, z0 * 0.6), vec(s * (w + 0.35), 0, z1 * 0.85), 0.42, STEEL, { bar: 0.05 }));
    } else if (this.maker === 'aegis') {
      this.both((s) => this.tank(vec(s * (w + 0.42), h * 0.25, z0 * 0.4), vec(s * (w + 0.42), h * 0.25, z1 * 0.75), 0.34, this.skin.accent!, STEEL, 14));
    } else {
      this.patches(4, w, h, z0, z1, 1.15);
    }
  }
  hull(rings: Vector3[][], more: Partial<Cladding> = {}) {
    this.loft(rings, () => ({ ...this.skin, ...more }));
    this.face(rings[0], FRAME, vec(0, 0, -1)); this.face(rings.at(-1)!, FRAME, vec(0, 0, 1));
  }
  /** Barrel, ribs, bell and fire. Leaves a mark where its flame starts. */
  engine(at: Vector3, r: number, long: number) {
    const p = (z: number) => vec(at.x, at.y, at.z + z), n = 3 + this.r.int(3);
    this.tube(p(-long), p(0), r * 0.9, r, 16, this.skin.paint); this.tube(p(-long * 1.12), p(-long), r * 0.62, r * 0.92, 16, STEEL);
    for (let i = 0; i < n; i++) this.tube(p(-long * (0.85 - 0.75 * i / n)), p(-long * (0.8 - 0.75 * i / n)), r * 1.1, r * 1.1, 16, i & 1 ? SOOT : STEEL);
    this.tube(p(0), p(r * 0.95), r * 0.72, r * 1.02, 18, SOOT, { caps: false }); this.tube(p(0), p(r * 0.95), r * 0.4, r * 0.96, 18, SOOT, { caps: false, inside: true });
    this.tube(p(r * 0.1), p(r * 0.12), r * 0.5, r * 0.5, 16, EMBER);
    this.mark(p(r * 0.8), r * 0.8);
  }
  /** A slab from root to tip, thinner at the end. Corners: front and back of the root, front and back of the tip. */
  blade(a: Vector3, b: Vector3, c: Vector3, d: Vector3, thick: number, more: Partial<Cladding> = {}) {
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(d, a)).normalize(), off = (p: Vector3, k: number) => p.clone().addScaledVector(n, k * thick), o = { ...this.skin, bays: 0, ...more };
    for (const s of [1, -1]) this.clad(off(a, s), off(b, s), off(d, s * 0.45), off(c, s * 0.45), n.clone().multiplyScalar(s), o);
    this.face([off(a, 1), off(c, 0.45), off(c, -0.45), off(a, -1)], STEEL, new Vector3().subVectors(a, b)); this.face([off(b, 1), off(d, 0.45), off(d, -0.45), off(b, -1)], STEEL, new Vector3().subVectors(b, a));
    this.face([off(c, 0.45), off(d, 0.45), off(d, -0.45), off(c, -0.45)], STEEL, new Vector3().subVectors(c, a));
  }
  light(p: Vector3, s: number, col = RED) { this.box(p, vec(s, s * 0.6, s * 1.4), col, s * 0.12); }
  /** Two arms and a collar holding a gun by its sides. */
  cradle(from: Vector3, gun: Vector3, wide: number, thick: number) {
    this.both((s) => { this.tube(vec(from.x + s * wide * 0.8, from.y, from.z), vec(gun.x + s * wide, gun.y, gun.z + wide * 0.4), thick, thick * 0.8, 8, STEEL); this.box(vec(gun.x + s * wide * 1.02, gun.y, gun.z + wide * 0.5), vec(thick * 1.6, wide * 0.8, wide * 1.3), this.skin.paint, thick * 0.3); });
    this.tube(vec(from.x, from.y + thick, from.z), vec(gun.x, gun.y + wide * 0.2, gun.z + wide * 1.2), thick * 0.5, thick * 0.5, 6, SOOT);
  }
  /** Somebody else's armour, bolted on wherever it fitted. */
  patches(n: number, w: number, h: number, z0: number, z1: number, size: number) {
    const r = this.r;
    for (let i = 0; i < n; i++) {
      const top = r.next() < 0.5, s = r.next() < 0.5 ? -1 : 1, at = top ? vec(r.range(-0.45, 0.45) * w, h * 1.02 * s, r.range(z0, z1)) : vec(w * 1.02 * s, r.range(-0.4, 0.4) * h, r.range(z0, z1)), k = size * r.range(0.6, 1.2);
      const c = paint(SCRAPS[r.int(5)], 0.3, 0.6, [2, 5, 6, 0][r.int(4)]);
      this.at(at, new Quaternion().setFromAxisAngle(vec(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)).normalize(), r.range(0.03, 0.16)), () => { this.box(vec(0, 0, 0), top ? vec(k, size * 0.13, k * r.range(0.8, 1.7)) : vec(size * 0.13, k * 0.8, k * r.range(0.8, 1.7)), c, size * 0.03); });
    }
  }
  whips(n: number, p: () => Vector3, long: number) { for (let i = 0; i < n; i++) { const a = p(), b = a.clone().add(vec(this.r.range(-0.2, 0.2) * long, long * this.r.range(0.6, 1), long * this.r.range(0, 0.6))); this.tube(a, b, 0.045, 0.018, 5, STEEL); } }
}

/** Small, fast, and never two alike: a gun with a reactor behind it and whatever wings were to hand. */
function raider(f: Hunter, r: Rng) {
  const w = r.range(1.05, 1.5), h = r.range(0.85, 1.25), cut = r.range(0.3, 0.62), low = r.range(0.3, 0.6), nose = r.range(-4, -3), y = r.range(0.1, 0.45), tail = r.range(3.6, 4.4);
  f.hull([ring(nose, w * 0.42, h * 0.36, y - 0.1, cut, low), ring(nose + 1.5, w * 0.8, h * 0.72, y, cut, low), ring(-0.4, w, h, y, cut, low), ring(2, w * 1.04, h * r.range(0.9, 1.1), y, cut, low), ring(tail, w * 0.72, h * 0.7, y, cut, low)]);
  f.cradle(vec(0, -0.35, nose + 1.8), vec(0, -0.6, -4.4), 1.05, 0.2);
  // Eyes: a slit, or a cluster of old lenses.
  if (r.next() < 0.5) { f.plate([vec(-w * 0.5, y + h * 0.42, nose + 0.35), vec(w * 0.5, y + h * 0.42, nose + 0.35), vec(w * 0.44, y + h * 0.86, nose + 1.75), vec(-w * 0.44, y + h * 0.86, nose + 1.75)], vec(0, 0.92, -0.4).normalize(), 0.07, 0.03, GLASS); f.box(vec(0, y + h * 0.5, nose + 0.5), vec(w * 0.7, 0.045, 0.06), RED, 0); }
  else for (let i = 0, n = 2 + r.int(3); i < n; i++) { const p = vec(r.range(-0.5, 0.5) * w, y + h * r.range(0.1, 0.5), nose - 0.02), a = r.range(0.1, 0.2); f.tube(p, p.clone().add(vec(0, 0, -0.28)), a, a, 12, SOOT); f.tube(p.clone().add(vec(0, 0, -0.27)), p.clone().add(vec(0, 0, -0.29)), a * 0.7, a * 0.7, 12, i ? GLASS : RED); }
  // Wings.
  const style = r.int(5), span = r.range(3.2, 4.8), lift = r.range(-1.5, 1.5), sweep = r.range(-2.2, 2.4), root = r.range(1.6, 2.6), pod = r.next() < 0.45;
  const wing = (s: number, dy: number, k: number) => {
    const a = vec(s * w * 0.85, y + dy * 0.25, -0.5), b = vec(s * w * 0.85, y + dy * 0.25, -0.5 + root), c = vec(s * span * k, y + dy, -0.5 + sweep), d = vec(s * span * k, y + dy, -0.5 + sweep + root * r.range(0.35, 0.65));
    f.blade(a, b, c, d, 0.17); f.light(d.clone().add(vec(s * 0.05, 0, 0.1)), 0.14);
    f.box(lerp3(c, d, 0.5).add(vec(s * 0.05, 0, 0)), vec(0.16, 0.34, c.distanceTo(d) * 1.15), f.skin.accent!, 0.04);
    if (pod) { const m = lerp3(lerp3(a, c, 0.62), lerp3(b, d, 0.62), 0.5); f.tank(m.clone().add(vec(0, -0.42, -0.7)), m.clone().add(vec(0, -0.42, 0.8)), 0.3, f.skin.accent!, STEEL, 12); }
  };
  if (style < 2) f.both((s) => wing(s, lift, 1));
  else if (style === 2) f.both((s) => { wing(s, 1.7, 0.8); wing(s, -1.7, 0.8); });
  else if (style === 3) { wing(1, lift, 1); wing(-1, lift, 0.62); f.tank(vec(-w * 1.5, y - 0.3, 0.2), vec(-w * 1.5, y - 0.3, 2.4), 0.55, f.skin.accent!, STEEL, 14); }
  else f.both((s) => { wing(s, -Math.abs(lift) - 0.6, 0.85); f.blade(vec(s * w * 0.5, y + h * 0.8, 1.6), vec(s * w * 0.5, y + h * 0.8, 3.4), vec(s * w * 0.9, y + h + 1.7, 3.1), vec(s * w * 0.9, y + h + 1.7, 4.1), 0.1); });
  const n = 1 + r.int(3);
  if (n === 1) f.engine(vec(0, y, tail + 0.5), r.range(0.75, 0.95), 1.6); else if (n === 2) f.both((s) => f.engine(vec(s * w * 0.75, y, tail + 0.4), r.range(0.55, 0.68), 2.4)); else { f.engine(vec(0, y + 0.55, tail + 0.4), 0.5, 1.7); f.both((s) => f.engine(vec(s * 0.72, y - 0.35, tail + 0.4), 0.48, 1.7)); }
  f.patches(3 + r.int(5), w, h, -1.6, 2.8, 1); f.makerGreebles(w, h, -1.5, 2.6); f.whips(1 + r.int(3), () => vec(r.range(-0.4, 0.4) * w, y + h * 0.9, r.range(0, 2.6)), 1.5);
  for (let i = 0; i < 4; i++) { const s = r.next() < 0.5 ? -1 : 1, z = r.range(-1.6, 1); f.tube(vec(s * w * 0.9, y - h * 0.5, z), vec(s * w * 0.6, y - h * 0.8, z + r.range(1, 2.2)), 0.07, 0.07, 6, SOOT); }
}

/** A gun nearly as long as the ship that carries it: coils and capacitors down a girder, radiators to throw off the heat, one cramped pod. */
function lancer(f: Hunter, r: Rng) {
  const y = r.range(0.1, 0.5), back = r.range(5.4, 6.4), coils = 4 + r.int(4);
  f.truss(vec(0, y - 0.35, -4), vec(0, y - 0.35, back - 0.6), 1.05, STEEL, { bar: 0.075 });
  f.tube(vec(0, y - 0.35, -4.4), vec(0, y - 0.35, back - 1), 0.24, 0.3, 12, SOOT);
  for (let i = 0; i < coils; i++) { const z = -3.2 + i * (5.6 / coils), a = r.range(0.72, 0.86); f.tube(vec(0, y - 0.35, z), vec(0, y - 0.35, z + 0.34), a, a, 14, i & 1 ? f.skin.accent! : f.skin.paint); f.tube(vec(0, y - 0.35, z + 0.1), vec(0, y - 0.35, z + 0.24), a * 1.06, a * 1.06, 14, SOOT); if (r.next() < 0.75) f.light(vec(0, y - 0.35 + a * 1.05, z + 0.17), 0.14, VIOLET); }
  f.cradle(vec(0, y - 0.35, -3.4), vec(0, -0.5, -5), 0.95, 0.16);
  // The body sits astern, slung to one side or over the top.
  const side = [-1, 0, 1][r.int(3)] * 0.9, up = side ? 0.5 : 1.15;
  f.hull([ring(0.4, 0.5, 0.45, y + up, 0.5, 0.4, side), ring(1.4, 0.95, 0.85, y + up, 0.5, 0.4, side), ring(3.6, 1.1, 1, y + up * 0.8, 0.45, 0.4, side * 0.7), ring(back - 0.4, 1.2, 0.95, y + up * 0.4, 0.4, 0.4, side * 0.3)]);
  f.plate([vec(side - 0.4, y + up + 0.3, 0.5), vec(side + 0.4, y + up + 0.3, 0.5), vec(side + 0.45, y + up + 0.72, 1.3), vec(side - 0.45, y + up + 0.72, 1.3)], vec(0, 0.88, -0.47).normalize(), 0.06, 0.03, GLASS); f.box(vec(side, y + up + 0.36, 0.62), vec(0.5, 0.04, 0.05), RED, 0);
  // Radiators, wide and thin.
  const fins = 2 + r.int(2) * 2, reach = r.range(4, 5.4), tilt = r.range(0.15, 0.7);
  for (let i = 0; i < fins; i++) { const s = i & 1 ? -1 : 1, t = i < 2 ? tilt : -tilt, d = vec(Math.cos(t) * s, Math.sin(t), 0), p = (k: number, z: number) => d.clone().multiplyScalar(k).add(vec(0, y, z)); f.blade(p(1, 1.6), p(1, 4.8), p(reach, 2.8), p(reach, 5), 0.06, { paint: STEEL, vents: 0.6, hatches: 0, accents: 0.1, size: 0.7 }); f.tube(p(0.8, 3.4), p(reach * 1.02, 3.9), 0.09, 0.05, 6, STEEL); f.light(p(reach * 1.03, 4.9), 0.13); }
  // Capacitors.
  for (let i = 0, n = 3 + r.int(4); i < n; i++) { const a = r.range(3.4, 6), k = vec(Math.cos(a) * 0.95, Math.sin(a) * 0.95 + y - 0.35, 0), z = r.range(-1.6, 1); f.tank(k.clone().setZ(z), k.clone().setZ(z + 1.3), 0.26, f.skin.accent!, STEEL, 10); }
  f.both((s) => f.engine(vec(s * 0.85, y, back + 0.5), 0.52, 1.5)); if (r.next() < 0.5) f.engine(vec(0, y + 0.85, back + 0.4), 0.38, 1.2);
  f.whips(2 + r.int(3), () => vec(side + r.range(-0.4, 0.4), y + up + 0.9, r.range(1.5, 3.4)), 2.2);
}

/** A minelayer: squat, overpowered, with its racks hung out behind it where a crew wouldn't want to be. */
function sapper(f: Hunter, r: Rng) {
  const w = r.range(1.7, 2.2), h = r.range(0.95, 1.3), cut = r.range(0.4, 0.7);
  f.hull([ring(-4.1, w * 0.5, h * 0.42, 0, cut, 0.5), ring(-2.8, w * 0.95, h * 0.85, 0, cut, 0.5), ring(-0.6, w, h, 0.05, cut, 0.4), ring(1.5, w * 0.8, h * 0.9, 0.1, cut, 0.4), ring(2.9, w * 0.42, h * 0.5, 0.2, cut, 0.4)]);
  f.plate([vec(-w * 0.55, h * 0.5, -3.75), vec(w * 0.55, h * 0.5, -3.75), vec(w * 0.6, h * 0.82, -2.9), vec(-w * 0.6, h * 0.82, -2.9)], vec(0, 0.92, -0.38).normalize(), 0.08, 0.03, GLASS);
  f.both((s) => { f.light(vec(s * w * 0.42, 0, -4.15), 0.2); f.light(vec(s * w * 0.42, -0.3, -4.1), 0.12, EMBER); });
  // Engines out on arms, well forward and twice the size they need to be.
  const x = r.range(2.9, 3.6), ey = r.range(-0.3, 0.7), ez = r.range(1.8, 2.8), er = r.range(0.78, 0.98);
  f.both((s) => { f.blade(vec(s * w * 0.8, 0.1, -1.8), vec(s * w * 0.8, 0.1, 0.6), vec(s * (x - er * 0.7), ey, -0.9), vec(s * (x - er * 0.7), ey, 0.8), 0.28); f.engine(vec(s * x, ey, ez), er, 3.6); f.hull([ring(-1.6, er * 0.9, er * 0.4, ey + er * 0.8, 0.5, 0.2, s * x), ring(1.2, er * 1.05, er * 0.45, ey + er * 0.85, 0.5, 0.2, s * x)]); f.light(vec(s * (x + er * 1.05), ey, 0.6), 0.16); });
  // The racks: rails astern with live mines hanging in them, and the launcher at the end.
  f.both((s) => { f.truss(vec(s * 0.95, 0.3, 2), vec(s * 0.95, 0.3, 5.2), 0.42, STEEL, { bar: 0.045 }); f.tube(vec(s * 0.95, 0.3, 5.2), vec(0, 0.3, 5.4), 0.09, 0.09, 6, STEEL); });
  const rows = 1 + r.int(2);
  for (let j = 0; j < rows; j++) for (let i = 0; i < 3; i++) f.both((s) => {
    const c = vec(s * (1.62 + j * 0.95), 0.3 - j * 0.3, 2.4 + i * 1), a = 0.4;
    f.tank(c.clone().add(vec(0, 0, -0.1)), c.clone().add(vec(0, 0, 0.1)), a, SOOT, STEEL, 12); f.tube(c.clone().add(vec(0, a * 0.7, 0)), c.clone().add(vec(0, a * 1.5, 0)), 0.07, 0.07, 6, STEEL); f.light(c.clone().add(vec(s * a * 0.98, 0, 0)), 0.09);
    if (!i) f.tube(vec(s * 0.95, 0.3, 2.4), vec(s * (1.62 + j * 0.95), 0.7, 2.4), 0.06, 0.06, 6, STEEL);
  });
  f.patches(4 + r.int(5), w, h, -2.6, 1, 1.2); f.whips(2, () => vec(r.range(-0.6, 0.6), h * 0.9, r.range(-1, 1)), 1.4);
}

/** A generator with just enough ship round it to follow the others about. Coils on four arms carry what the dish throws out. */
function warden(f: Hunter, r: Rng) {
  const w = r.range(2.3, 2.9), h = r.range(1.9, 2.4), cut = r.range(0.35, 0.6);
  f.hull([ring(-6.6, w * 0.4, h * 0.4, -0.2, cut, 0.4), ring(-5, w * 0.8, h * 0.8, 0, cut, 0.4), ring(-1.6, w, h, 0, cut, 0.4), ring(2.8, w * 1.06, h * 1.04, 0, cut, 0.4), ring(5.6, w * 0.8, h * 0.85, 0, cut, 0.4)], { windows: 0.12, lamp: lamp(0.6, 0.16, 0.05) });
  f.plate([vec(-w * 0.35, h * 0.42, -6.1), vec(w * 0.35, h * 0.42, -6.1), vec(w * 0.45, h * 0.74, -5.2), vec(-w * 0.45, h * 0.74, -5.2)], vec(0, 0.92, -0.38).normalize(), 0.1, 0.04, GLASS); f.box(vec(0, h * 0.2, -6.65), vec(w * 0.5, 0.08, 0.08), RED, 0);
  // The dish's tower.
  f.tube(vec(0, h * 0.8, 0), vec(0, 4.2, 0), 1.5, 0.9, 12, f.skin.paint); for (const y of [2.6, 3.2, 3.8]) f.tube(vec(0, y, 0), vec(0, y + 0.22, 0), 1.6 - (y - 2.6) * 0.3, 1.6 - (y - 2.6) * 0.3, 16, y === 3.2 ? SOOT : STEEL);
  f.tube(vec(0, 2.95, 0), vec(0, 3.05, 0), 1.42, 1.42, 16, COLD);
  // Arms.
  const n = 3 + r.int(3), big = r.range(5.4, 6.8), z = r.range(1.2, 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (n === 4 ? 0.785 : 0.5), d = vec(Math.cos(a), Math.sin(a), 0), p = (k: number, zz: number) => d.clone().multiplyScalar(k).setZ(zz);
    f.blade(p(w * 0.8, z - 1), p(w * 0.8, z + 1.4), p(big, z - 1.8), p(big, z - 0.4), 0.32);
    f.box(p(big, z - 1.3), vec(1.1, 1.1, 2.8), f.skin.accent!, 0.2); for (const k of [-2.3, -1.5, -0.7]) f.tube(p(big, z + k), p(big, z + k + 0.2), 0.78, 0.78, 14, SOOT); f.tube(p(big, z - 2.75), p(big, z - 2.95), 0.42, 0.42, 14, COLD); f.light(p(big + 0.62, z), 0.18);
  }
  // Brackets for its armour and its one gun.
  f.both((s) => { f.box(vec(s * (w + 1.1), 0, -1.5), vec(2.6, 0.9, 2.2), STEEL, 0.15); });
  f.tube(vec(0, -h * 0.8, -4), vec(0, -2.9, -4), 1, 0.8, 12, STEEL);
  const k = 2 + r.int(3); for (let i = 0; i < k; i++) { const a = (i / k) * Math.PI * 2 + (k === 2 ? 0 : 0.785); f.engine(vec(Math.cos(a) * w * 0.55, Math.sin(a) * h * 0.55 * Number(k > 2), 6.4), k === 2 ? 0.85 : 0.68, 1.3); }
  f.patches(5 + r.int(5), w, h, -4, 4, 1.8); f.makerGreebles(w, h, -3.5, 3.5); f.whips(3, () => vec(r.range(-1, 1), h, r.range(-3.5, 3)), 2.4);
}

/** Interceptor: razor-lean twin-engine flanker with forward-swept scissor wings and needle nose. */
function interceptor(f: Hunter, r: Rng) {
  const w = r.range(0.85, 1.15), h = r.range(0.65, 0.88), nose = r.range(-5.4, -4.4), tail = r.range(3.6, 4.4);
  f.hull([ring(nose, w * 0.22, h * 0.22, 0.1, 0.5, 0.5), ring(nose + 2.2, w * 0.72, h * 0.68, 0.15, 0.45, 0.45), ring(0.2, w, h, 0.15, 0.4, 0.4), ring(tail, w * 0.85, h * 0.65, 0.1, 0.45, 0.45)]);
  f.plate([vec(-w * 0.45, h * 0.55, nose + 1.4), vec(w * 0.45, h * 0.55, nose + 1.4), vec(w * 0.42, h * 0.92, nose + 3.0), vec(-w * 0.42, h * 0.92, nose + 3.0)], vec(0, 0.92, -0.38).normalize(), 0.06, 0.025, GLASS);
  f.cradle(vec(0, -0.35, -1.8), vec(0, -0.5, -4.6), 0.88, 0.16);
  const span = r.range(3.8, 5.2), forwardSweep = r.next() < 0.65 ? -r.range(1.6, 2.8) : r.range(1.0, 2.2);
  f.both((s) => {
    f.blade(vec(s * w * 0.85, 0.1, -0.6), vec(s * w * 0.85, 0.1, 2.2), vec(s * span, r.range(-0.6, 0.8), forwardSweep), vec(s * span, r.range(-0.6, 0.8), forwardSweep + 1.4), 0.12);
    f.engine(vec(s * (w + 0.58), 0.08, tail + 0.55), r.range(0.56, 0.72), 2.8);
    f.light(vec(s * span, 0.1, forwardSweep + 0.4), 0.14, f.strobe);
  });
  f.makerGreebles(w, h, -1.2, 2.4);
}

/** Gunship: heavy dual-weapon assault corvette with twin outrigger pods and armored dorsal spine. */
function gunship(f: Hunter, r: Rng) {
  const w = r.range(2.2, 2.7), h = r.range(1.5, 1.9), nose = -5.4, tail = 5.4;
  f.hull([ring(nose, w * 0.52, h * 0.46, 0, 0.35, 0.35), ring(-3.2, w * 0.95, h * 0.88, 0.05, 0.35, 0.35), ring(0.5, w * 1.08, h, 0.08, 0.35, 0.35), ring(3.5, w * 0.96, h * 0.92, 0.05, 0.35, 0.35), ring(tail, w * 0.72, h * 0.68, 0, 0.4, 0.4)], { windows: 0.1, lamp: f.strobe });
  f.plate([vec(-w * 0.48, h * 0.52, -4.6), vec(w * 0.48, h * 0.52, -4.6), vec(w * 0.56, h * 0.86, -3.2), vec(-w * 0.56, h * 0.86, -3.2)], vec(0, 0.9, -0.42).normalize(), 0.1, 0.04, GLASS);
  f.both((s) => {
    // Heavy twin weapon pylons carrying two rip-able modular weapons!
    f.blade(vec(s * w * 0.88, 0.1, -2.6), vec(s * w * 0.88, 0.1, 1.8), vec(s * 4.9, -0.2, -3.2), vec(s * 4.9, -0.2, 0.6), 0.36);
    f.box(vec(s * 4.8, -0.2, -1.5), vec(1.1, 1.1, 3.6), f.skin.accent!, 0.18);
    f.cradle(vec(s * 4.4, -0.2, -2.8), vec(s * 4.8, -0.2, -4.6), 0.95, 0.2);
    f.engine(vec(s * (w * 0.72), 0.0, tail + 0.7), 0.85, 2.2);
    f.light(vec(s * 5.4, -0.1, -1.6), 0.18, f.strobe);
  });
  f.engine(vec(0, 0.4, tail + 0.6), 0.7, 1.8);
  f.makerGreebles(w, h, -2.6, 3.6);
  f.whips(2, () => vec(r.range(-0.8, 0.8), h * 0.95, r.range(-1, 2.5)), 2.0);
}

/** A shield projector: a shallow dish on a gimbal, its throat alight. Stands where the module is, facing up. */
export function emitter() {
  const f = new Forge(9), coat = paint([0.1, 0.1, 0.1], 0.5, 0.5, 1);
  f.tube(vec(0, -1.2, 0), vec(0, -0.3, 0), 0.8, 0.5, 14, STEEL);
  let last = 0.4, y = -0.4;
  for (const k of [0.5, 0.8, 1]) { const up = -0.4 + 1.1 * k * k; f.tube(vec(0, y, 0), vec(0, up, 0), last, 2.2 * k, 24, coat, { caps: false }); f.tube(vec(0, y, 0), vec(0, up, 0), last * 0.96, 2.2 * k * 0.97, 24, STEEL, { caps: false, inside: true }); last = 2.2 * k; y = up; }
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; f.box(vec(Math.cos(a) * 2.15, 0.62, Math.sin(a) * 2.15), vec(0.3, 0.42, 0.3), i & 1 ? SOOT : paint([0.15, 0.06, 0.035]), 0.05); }
  f.tube(vec(0, -0.3, 0), vec(0, 0.9, 0), 0.32, 0.18, 12, STEEL); f.tube(vec(0, 0.9, 0), vec(0, 1.3, 0), 0.34, 0.24, 14, COLD); f.tube(vec(0, -0.22, 0), vec(0, -0.16, 0), 0.9, 0.9, 20, COLD);
  return f.done();
}

/** Everything the drawing board needs for one enemy. `scale` takes it to real size; `marks` are where its flames start, x y z and width, already real size. */
export function hunter(o: Foe) {
  if (o.type === 'hulk' || o.type === 'capital') {
    const r = new Forge(o.look).r, c = o.capital, length = c?.length ?? 36, cls = c?.cls ?? (['warship', 'hauler', 'freighter', 'tanker'] as const)[r.int(4)], f = vessel({ seed: o.look % 1e6, cls, length, girth: c?.girth ?? r.range(0.185, 0.21), from: 0, to: 1, wreck: 0, hostile: true, mounts: o.mounts });
    return { cast: f.cast, marks: f.marks.map((x) => x * length / 1000), scale: length / 1000 };
  }
  const role = o.type as SmallRole;
  const f = new Hunter(o.look, { raider: 0.9, lancer: 0.85, sapper: 1, warden: 1.5, interceptor: 0.82, gunship: 1.35 }[role], role);
  ({ raider, lancer, sapper, warden, interceptor, gunship })[role](f, f.r);
  return { cast: f.done(), marks: f.marks, scale: 1 };
}
