import { Quaternion, Vector3 } from 'three';
import { Forge, vec, type Cast, type Cladding, type Paint } from './kit';

/**
 * The guns you tear off other people. All of them point along -z and are built at the size of a raider's own gun;
 * whoever carries one scales it. The same casting hangs on their ships, drifts loose, and ends up on yours.
 */
const paint = (c: [number, number, number], metal: number, rough: number, layer: number): Paint => ({ c, metal, rough, layer });
const lamp = (r: number, g: number, b: number): Paint => ({ c: [r, g, b], metal: 0, rough: 0.5, layer: 3, glow: 1 });
const FRAME = paint([0.05, 0.049, 0.047], 0.6, 0.6, 1), STEEL = paint([0.16, 0.157, 0.15], 0.88, 0.4, 1), GUNMETAL = paint([0.062, 0.062, 0.066], 0.85, 0.46, 0), SOOT = paint([0.022, 0.021, 0.02], 0.6, 0.7, 0);
const DRAB = paint([0.118, 0.112, 0.08], 0.15, 0.62, 6), OCHRE = paint([0.25, 0.145, 0.05], 0.12, 0.62, 6), OXIDE = paint([0.17, 0.05, 0.03], 0.12, 0.62, 6), GREY = paint([0.13, 0.135, 0.14], 0.2, 0.58, 6), COPPER = paint([0.36, 0.165, 0.085], 0.95, 0.38, 1), CERAMIC = paint([0.3, 0.29, 0.26], 0.02, 0.5, 2), BRASS = paint([0.34, 0.24, 0.1], 0.9, 0.4, 1), RUBBER = paint([0.02, 0.02, 0.02], 0, 0.8, 3);
const AMBER = lamp(0.55, 0.2, 0.03), RED = lamp(0.9, 0.04, 0.015), COLD = lamp(0.1, 0.24, 0.42);
const X = vec(1, 0, 0), Z = vec(0, 0, 1);

const skin = (p: Paint, size: number, more: Partial<Cladding> = {}): Cladding => ({ size, lift: size * 0.045, gap: size * 0.035, bevel: size * 0.032, paint: p, under: FRAME, accent: GUNMETAL, accents: 0.15, vents: 0.08, hatches: 0.35, bays: 0.04, ...more });
/** Eight corners of a box with its long edges cut off. */
const oct = (z: number, w: number, h: number, y = 0, cut = 0.3, x = 0) => { const c = Math.min(w, h) * cut; return [vec(x - w + c, y + h, z), vec(x + w - c, y + h, z), vec(x + w, y + h - c, z), vec(x + w, y - h + c, z), vec(x + w - c, y - h, z), vec(x - w + c, y - h, z), vec(x - w, y - h + c, z), vec(x - w, y + h - c, z)]; };

class Gun extends Forge {
  body(rings: Vector3[][], c: Cladding) { this.loft(rings, () => c); this.face(rings[0], FRAME, vec(0, 0, -1)); this.face(rings.at(-1)!, FRAME, Z); }
  /** A ring of bolt heads round a flange facing along the gun. */
  bolts(c: Vector3, r: number, n: number, s: number) { for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, p = vec(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, c.z); this.tube(p, p.clone().setZ(p.z - s * 0.8), s, s, 6, STEEL, { flat: true }); } }
  /** A hose that sags between its two ends. */
  hose(a: Vector3, b: Vector3, r: number, sag: Vector3, p = RUBBER) {
    const n = 7, at = (k: number) => new Vector3().lerpVectors(a, b, k).addScaledVector(sag, Math.sin(k * Math.PI));
    for (let i = 0; i < n; i++) this.tube(at(i / n), at((i + 1) / n), r, r, 7, p, { caps: false });
    for (const k of [0, 1]) this.tube(at(k), at(k ? 1 - 0.06 : 0.06), r * 1.5, r * 1.5, 8, STEEL);
  }
}

/** Four short, very wide barrels round one breech, a drum of shells beside it, and recoil gear big enough for something ten times the size. */
export function flak(): Cast {
  const f = new Gun(3), r = f.r;
  f.body([oct(-0.42, 0.5, 0.5), oct(-0.2, 0.62, 0.6), oct(0.75, 0.62, 0.6), oct(1.05, 0.5, 0.52), oct(1.72, 0.44, 0.42, -0.04)], skin(DRAB, 0.42, { accent: OCHRE, accents: 0.18 }));
  // Breech ring and its flange.
  f.tube(vec(0, 0, -0.42), vec(0, 0, -0.62), 0.58, 0.55, 24, STEEL); f.tube(vec(0, 0, -0.62), vec(0, 0, -0.68), 0.62, 0.62, 24, GUNMETAL); f.bolts(vec(0, 0, -0.68), 0.55, 14, 0.028);
  for (let i = 0; i < 4; i++) {
    const a = (i + 0.5) * Math.PI / 2, x = Math.cos(a) * 0.3, y = Math.sin(a) * 0.3, p = (z: number) => vec(x, y, z);
    f.tube(p(-0.66), p(-1.05), 0.25, 0.225, 18, GUNMETAL, { caps: false });
    // Jacket: rings of cooling fins, each a little further from the next.
    for (let k = 0; k < 7; k++) f.tube(p(-0.76 - k * 0.075), p(-0.795 - k * 0.075), 0.268 - k * 0.004, 0.268 - k * 0.004, 18, k & 1 ? STEEL : GUNMETAL);
    f.tube(p(-1.05), p(-1.86), 0.2, 0.185, 18, STEEL, { caps: false });
    // Muzzle brake: a fat collar with slots cut in both sides, black with old smoke.
    f.tube(p(-1.72), p(-1.78), 0.23, 0.25, 18, SOOT, { caps: false }); f.tube(p(-1.78), p(-2.16), 0.25, 0.25, 18, SOOT, { caps: false }); f.tube(p(-2.16), p(-2.2), 0.25, 0.225, 18, STEEL, { caps: false });
    f.tube(p(-2.2), p(-1.5), 0.165, 0.15, 18, SOOT, { caps: false, inside: true }); f.tube(p(-2.2), p(-2.195), 0.225, 0.165, 18, SOOT, { caps: false });
    f.tube(p(-1.51), p(-1.5), 0.15, 0.15, 14, SOOT);
    for (let k = 0; k < 3; k++) for (const s of [0, Math.PI]) { const d = a + s + 0.6; f.box(vec(x + Math.cos(d) * 0.245, y + Math.sin(d) * 0.245, -1.87 - k * 0.1), vec(0.07, 0.07, 0.045), FRAME, 0.004); }
  }
  // Clamp that keeps the four from beating each other to pieces.
  for (const z of [-1.24, -1.6]) { f.tube(vec(0, 0, z), vec(0, 0, z - 0.09), 0.56, 0.56, 8, OXIDE, { flat: true }); f.bolts(vec(0, 0, z - 0.09), 0.49, 8, 0.025); }
  // Recoil cylinders along the top, rods bright where they slide.
  f.both((s) => { f.tank(vec(s * 0.26, 0.66, 0.72), vec(s * 0.26, 0.66, -0.36), 0.1, GUNMETAL, STEEL, 12); f.tube(vec(s * 0.26, 0.66, -0.4), vec(s * 0.26, 0.62, -1.24), 0.045, 0.045, 10, paint([0.42, 0.42, 0.42], 0.95, 0.22, 1)); f.box(vec(s * 0.26, 0.55, -1.27), vec(0.16, 0.22, 0.1), STEEL, 0.02); });
  // Drum, its feed, and the last few shells showing.
  f.tube(vec(0.78, -0.4, 0.02), vec(0.78, -0.4, 0.98), 0.44, 0.44, 24, DRAB); for (const z of [0.0, 0.32, 0.64, 0.96]) f.tube(vec(0.78, -0.4, z), vec(0.78, -0.4, z + 0.05), 0.465, 0.465, 24, z === 0.32 ? OCHRE : GUNMETAL);
  f.tube(vec(0.78, -0.4, -0.06), vec(0.78, -0.4, 0.02), 0.16, 0.2, 14, STEEL); f.bolts(vec(0.78, -0.4, 0), 0.36, 8, 0.026);
  for (let i = 0; i < 6; i++) { const k = i / 5, c = vec(0.78 - 0.36 * k, 0.1 + 0.34 * Math.sin(k * 2.4), 0.5); f.box(c, vec(0.13, 0.16, 0.62), i & 1 ? GUNMETAL : STEEL, 0.02); f.tube(c.clone().setZ(0.12), c.clone().setZ(0.2), 0.05, 0.05, 8, BRASS); }
  // Yoke and slide rails underneath the mount.
  f.both((s) => { f.box(vec(s * 0.36, -0.7, 0.35), vec(0.13, 0.13, 1.9), STEEL, 0.02); for (const z of [-0.35, 0.3, 0.95]) f.box(vec(s * 0.36, -0.66, z), vec(0.2, 0.22, 0.16), GUNMETAL, 0.025); });
  f.box(vec(-0.66, 0.08, 0.35), vec(0.18, 0.5, 0.8), GUNMETAL, 0.03); f.box(vec(-0.77, 0.2, 0.2), vec(0.05, 0.06, 0.1), AMBER, 0.01); f.box(vec(-0.77, 0.2, 0.42), vec(0.05, 0.06, 0.1), RED, 0.01);
  f.hose(vec(-0.62, 0.3, 0.7), vec(-0.4, 0.1, 1.6), 0.045, vec(-0.22, 0.12, 0)); f.hose(vec(-0.6, -0.2, 0.7), vec(-0.36, -0.24, 1.62), 0.035, vec(-0.25, -0.05, 0)); f.hose(vec(-0.3, 0.66, 0.78), vec(-0.34, 0.3, 1.5), 0.03, vec(-0.05, 0.16, 0));
  f.tube(vec(0, -0.04, 1.72), vec(0, -0.04, 1.86), 0.3, 0.24, 14, STEEL); for (let i = 0; i < 5; i++) f.box(vec(r.range(-0.4, 0.4), 0.6, 0.1 + i * 0.2), vec(r.range(0.08, 0.2), 0.05, r.range(0.06, 0.12)), i & 1 ? STEEL : GUNMETAL, 0.012);
  return f.done();
}

/** Two bus bars nine metres long, held apart by ceramic and held together by everything else. Most of it is there to stop it bursting. */
export function rail(): Cast {
  const f = new Gun(5), r = f.r, up = (a: number) => new Quaternion().setFromAxisAngle(Z, a);
  // Breech block, with its loader and the capacitors that fill it.
  f.body([oct(-0.3, 0.52, 0.5), oct(0, 0.68, 0.62), oct(1.5, 0.7, 0.64), oct(2.1, 0.58, 0.54), oct(3.0, 0.5, 0.44)], skin(GREY, 0.5, { accent: OXIDE, accents: 0.12, vents: 0.14 }));
  f.both((s) => {
    for (let i = 0; i < 4; i++) { const y = 0.36 - i * 0.26, x = 0.9 + (i % 2) * 0.05; f.tank(vec(s * x, y, 0.1), vec(s * x, y, 1.75), 0.125, i === 1 ? OXIDE : GUNMETAL, STEEL, 12); f.tube(vec(s * x, y, 0.02), vec(s * x, y, -0.12), 0.04, 0.03, 8, CERAMIC); f.hose(vec(s * x, y, -0.1), vec(s * 0.34, y * 0.5, -0.5), 0.032, vec(s * 0.16, 0, -0.06), i & 1 ? RUBBER : COPPER); }
    f.box(vec(s * 0.8, -0.02, 0.9), vec(0.1, 1.05, 0.12), STEEL, 0.02); f.box(vec(s * 1.06, -0.02, 0.9), vec(0.05, 0.9, 0.2), GUNMETAL, 0.015);
  });
  // The bars: copper face to face, steel outside, a gap you could put your arm through.
  for (const s of [1, -1]) {
    f.box(vec(0, s * 0.17, -3.5), vec(0.24, 0.1, 6.5), COPPER, 0.012); f.box(vec(0, s * 0.285, -3.45), vec(0.34, 0.12, 6.4), STEEL, 0.02);
    f.box(vec(0, s * 0.4, -3.1), vec(0.16, 0.11, 5.5), GUNMETAL, 0.02);
    for (let i = 0; i < 22; i++) f.box(vec(0, s * 0.47, -0.6 - i * 0.25), vec(0.13, 0.05, 0.13), i % 5 === 2 ? STEEL : GUNMETAL, 0.01);
  }
  // Clamps get closer together towards the breech, where the force is.
  let z = -0.55; for (let i = 0; z > -6.5; i++) {
    f.tube(vec(0, 0, z), vec(0, 0, z - 0.13), 0.56, 0.56, 8, i % 3 === 1 ? OXIDE : GUNMETAL, { flat: true, caps: false }); f.tube(vec(0, 0, z), vec(0, 0, z - 0.13), 0.44, 0.44, 8, FRAME, { flat: true, caps: false, inside: true });
    for (const zz of [z, z - 0.13]) for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2, b = ((k + 1) / 8) * Math.PI * 2, q = (t: number, R: number) => vec(-Math.sin(t) * R, Math.cos(t) * R, zz); f.face([q(a, 0.44), q(b, 0.44), q(b, 0.56), q(a, 0.56)], STEEL, vec(0, 0, zz === z ? 1 : -1)); }
    for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) f.at(vec(0, 0, z - 0.065), up(a), () => { f.tube(vec(0, 0.55, 0), vec(0, 0.62, 0), 0.05, 0.05, 6, STEEL, { flat: true }); f.box(vec(0, 0.47, 0), vec(0.12, 0.1, 0.1), CERAMIC, 0.01); });
    f.both((s) => f.box(vec(s * 0.3, 0, z - 0.065), vec(0.22, 0.24, 0.1), CERAMIC, 0.02));
    z -= 0.5 + i * 0.055;
  }
  // Tension rods the whole way down, coolant beside them.
  for (const a of [0.785, 2.356, 3.927, 5.498]) f.tube(vec(Math.cos(a) * 0.5, Math.sin(a) * 0.5, -0.2), vec(Math.cos(a) * 0.5, Math.sin(a) * 0.5, -6.6), 0.03, 0.03, 7, STEEL);
  f.both((s) => { f.tube(vec(s * 0.24, 0.42, 0), vec(s * 0.24, 0.42, -5.4), 0.035, 0.035, 7, s > 0 ? COPPER : RUBBER); f.box(vec(s * 0.2, 0, -3.3), vec(0.02, 0.05, 5.6), COLD, 0); });
  // Muzzle: shoe, arc horns, everything round it burnt.
  f.both((s) => { f.box(vec(s * 0.3, 0, -6.6), vec(0.14, 0.86, 0.36), SOOT, 0.03); f.tube(vec(s * 0.26, 0.3, -6.7), vec(s * 0.36, 0.5, -7.0), 0.035, 0.015, 7, COPPER); f.tube(vec(s * 0.26, -0.3, -6.7), vec(s * 0.36, -0.5, -7.0), 0.035, 0.015, 7, COPPER); });
  f.box(vec(0, 0.46, -6.6), vec(0.6, 0.14, 0.36), SOOT, 0.03); f.box(vec(0, -0.46, -6.6), vec(0.6, 0.14, 0.36), SOOT, 0.03);
  // Mount shoes, a sight, a grab rail, labels' worth of lamps.
  for (const q of [0.35, 1.55]) f.box(vec(0, 0.74, q), vec(0.5, 0.18, 0.3), STEEL, 0.03);
  f.box(vec(0.3, 0.76, 0.95), vec(0.2, 0.16, 0.6), GUNMETAL, 0.03); f.tube(vec(0.3, 0.76, 0.64), vec(0.3, 0.76, 0.6), 0.06, 0.06, 12, SOOT);
  f.box(vec(-0.71, 0.4, 1.7), vec(0.04, 0.05, 0.12), AMBER, 0.008); f.box(vec(-0.71, 0.4, 1.9), vec(0.04, 0.05, 0.12), RED, 0.008);
  for (let i = 0; i < 6; i++) f.box(vec(0, -0.62 - 0.02 * (i % 2), 0.2 + i * 0.22), vec(r.range(0.7, 0.95), 0.12, 0.05), GUNMETAL, 0.01);
  f.tube(vec(0, 0, 3), vec(0, 0, 3.15), 0.34, 0.28, 14, STEEL); f.bolts(vec(0, 0, 3), 0.4, 10, 0.03);
  return f.done();
}

/** One mine, as it leaves the tube: a dense core in a cage, with the motors that hold it still. About 1.7 across. */
function canister(f: Gun) {
  f.tube(vec(0, 0, -0.62), vec(0, 0, 0.62), 0.6, 0.6, 16, GUNMETAL, { caps: false });
  for (const s of [1, -1]) { f.tube(vec(0, 0, s * 0.62), vec(0, 0, s * 0.8), 0.6, 0.34, 16, OCHRE); f.tube(vec(0, 0, s * 0.8), vec(0, 0, s * 0.9), 0.2, 0.16, 12, STEEL); f.tube(vec(0, 0, s * 0.9), vec(0, 0, s * 0.905), 0.1, 0.1, 12, COLD); }
  for (const z of [-0.5, 0, 0.5]) f.tube(vec(0, 0, z - 0.07), vec(0, 0, z + 0.07), 0.66, 0.66, 16, z ? STEEL : OXIDE);
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a); f.tube(vec(x * 0.7, y * 0.7, -0.66), vec(x * 0.7, y * 0.7, 0.66), 0.045, 0.045, 7, STEEL); if (i & 1) { f.tube(vec(x * 0.62, y * 0.62, 0), vec(x * 0.98, y * 0.98, 0), 0.07, 0.04, 7, GUNMETAL); f.tube(vec(x * 0.98, y * 0.98, 0), vec(x * 1.02, y * 1.02, 0), 0.06, 0.06, 7, RED); } }
}
export function mineShell(): Cast { const f = new Gun(8); canister(f); return f.done(); }

/** A revolver with a mine in every chamber and one tube to throw them down. */
export function mine(): Cast {
  const f = new Gun(7);
  // Spindle and the two spiders that carry the chambers.
  f.tube(vec(0, 0, -0.75), vec(0, 0, 1.75), 0.32, 0.32, 16, STEEL); f.tube(vec(0, 0, 1.3), vec(0, 0, 1.8), 0.6, 0.5, 18, GUNMETAL); f.bolts(vec(0, 0, 1.3), 0.5, 10, 0.035);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2, c = vec(Math.cos(a) * 0.98, Math.sin(a) * 0.98, 0.35);
    for (const z of [-0.45, 0.4, 1.15]) { f.tube(c.clone().setZ(z - 0.08), c.clone().setZ(z + 0.08), 0.62, 0.62, 8, z === 0.4 ? OCHRE : GUNMETAL, { flat: true, caps: false }); f.tube(c.clone().setZ(z - 0.08), c.clone().setZ(z + 0.08), 0.54, 0.54, 8, FRAME, { flat: true, caps: false, inside: true }); f.tube(vec(Math.cos(a) * 0.25, Math.sin(a) * 0.25, z), vec(Math.cos(a) * 0.45, Math.sin(a) * 0.45, z), 0.09, 0.09, 8, STEEL); }
    if (i) f.at(c, null, () => canister(f), 0.82);
  }
  // The tube: ribbed, open at the front, bottom of the ring.
  const y = -0.98, p = (z: number) => vec(0, y, z);
  f.tube(p(1.2), p(-1.85), 0.56, 0.56, 24, DRAB, { caps: false }); f.tube(p(-1.85), p(0.2), 0.5, 0.46, 24, SOOT, { caps: false, inside: true }); f.tube(p(0.19), p(0.2), 0.46, 0.46, 20, SOOT); f.tube(p(-1.85), p(-1.9), 0.62, 0.62, 24, STEEL, { caps: false }); f.tube(p(-1.9), p(-1.895), 0.62, 0.5, 24, SOOT, { caps: false });
  for (let i = 0; i < 6; i++) f.tube(p(-0.7 - i * 0.18), p(-0.76 - i * 0.18), 0.6, 0.6, 24, i & 1 ? GUNMETAL : STEEL); f.tube(p(1.2), p(1.36), 0.56, 0.4, 24, STEEL);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.4; f.box(vec(Math.cos(a) * 0.56, y + Math.sin(a) * 0.56, -1.75), vec(0.1, 0.1, 0.14), AMBER, 0.02); }
  // Drive motor and the armoured hood over the top.
  f.body([oct(-0.55, 1.0, 0.16, 1.5, 0.4), oct(0.1, 1.2, 0.22, 1.62, 0.4), oct(1.2, 1.1, 0.2, 1.58, 0.4)], skin(DRAB, 0.5, { bays: 0 })); f.both((s) => f.tube(vec(s * 0.8, 1.5, 0.3), vec(s * 0.5, 0.3, 1.45), 0.08, 0.08, 8, STEEL));
  f.tank(vec(-0.5, 0.5, 1.4), vec(0.5, 0.5, 1.4), 0.2, OXIDE, STEEL, 12); f.hose(vec(0.55, 0.5, 1.4), vec(0.3, y + 0.5, 0.9), 0.045, vec(0.3, -0.1, 0.2)); f.hose(vec(-0.55, 0.5, 1.4), vec(-0.3, y + 0.5, 0.9), 0.045, vec(-0.3, -0.1, 0.2));
  return f.done();
}

/** Armour from a ship ten times your size: a slab, a gap, another slab, and blocks of reactive filler bolted on wherever it had been hit. Faces along x. */
export function plate(): Cast {
  const f = new Gun(13), r = f.r, w = 3.0, l = 3.9, edge = (x: number, k: number) => [vec(x, -w * k + 0.7, -l * k), vec(x, w * k - 0.7, -l * k), vec(x, w * k, -l * k + 0.9), vec(x, w * k, l * k - 0.9), vec(x, w * k - 0.7, l * k), vec(x, -w * k + 0.7, l * k), vec(x, -w * k, l * k - 0.9), vec(x, -w * k, -l * k + 0.9)];
  f.plate(edge(-0.3, 1), X.clone().negate(), 0.28, 0.12, GUNMETAL); f.face(edge(-0.3, 1), FRAME, X); f.plate(edge(0.06, 0.97), X, 0.24, 0.14, GREY); f.face(edge(0.06, 0.97), FRAME, X.clone().negate());
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) f.box(vec(-0.12, s * (w - 0.35), -l + 0.95 + i * 0.75), vec(0.34, 0.2, 0.22), STEEL, 0.03);
  for (let i = 0; i < 6; i++) for (let k = 0; k < 4; k++) {
    if (r.next() < 0.2) continue;
    const c = vec(0.42, -w + 1 + k * 1.33, -l + 0.95 + i * 1.2), p = r.next() < 0.15 ? OXIDE : r.next() < 0.3 ? DRAB : GREY;
    f.box(c, vec(0.26, 1.2, 1.06), p, 0.05); for (const a of [-0.48, 0.48]) for (const b of [-0.42, 0.42]) f.tube(vec(0.54, c.y + a, c.z + b), vec(0.6, c.y + a, c.z + b), 0.055, 0.055, 6, STEEL, { flat: true });
    if (r.next() < 0.25) f.box(vec(0.58, c.y, c.z), vec(0.06, 0.6, 0.5), GUNMETAL, 0.02);
  }
  f.truss(vec(-0.75, -2.2, -2.8), vec(-0.75, -2.2, 2.8), 0.35, STEEL, { bar: 0.05 }); f.truss(vec(-0.75, 2.2, -2.8), vec(-0.75, 2.2, 2.8), 0.35, STEEL, { bar: 0.05 });
  return f.done();
}

/** Six-barrel rotary Gatling autocannon with slotted heat-shroud and under-slung belt drum. */
export function rotary(): Cast {
  const f = new Gun(17);
  f.body([oct(-0.35, 0.44, 0.44), oct(0.1, 0.56, 0.54), oct(1.25, 0.54, 0.52), oct(1.85, 0.42, 0.38)], skin(GREY, 0.4, { accent: OCHRE, accents: 0.2 }));
  f.tube(vec(0, 0, -0.35), vec(0, 0, -0.55), 0.52, 0.48, 20, STEEL);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2, x = Math.cos(a) * 0.28, y = Math.sin(a) * 0.28;
    f.tube(vec(x, y, -0.52), vec(x, y, -2.95), 0.085, 0.08, 10, i & 1 ? STEEL : GUNMETAL);
  }
  for (const z of [-1.1, -1.9, -2.65]) f.tube(vec(0, 0, z), vec(0, 0, z - 0.14), 0.42, 0.42, 16, z === -2.65 ? SOOT : OXIDE);
  f.tube(vec(0, -0.68, 0.25), vec(0, -0.68, 1.15), 0.44, 0.44, 20, DRAB);
  f.box(vec(0.45, -0.35, 0.65), vec(0.18, 0.42, 0.55), BRASS, 0.02);
  f.box(vec(0, 0.56, 0.45), vec(0.22, 0.12, 0.8), AMBER, 0.015);
  return f.done();
}

/** Nine-cell micro-missile swarm pod: armored rectangular hive with glowing warhead tips and rear vent grid. */
export function swarm(): Cast {
  const f = new Gun(23);
  f.body([oct(-1.45, 0.82, 0.72, 0, 0.14), oct(-1.1, 0.92, 0.8, 0, 0.14), oct(1.1, 0.92, 0.8, 0, 0.14), oct(1.55, 0.78, 0.66, 0, 0.18)], skin(DRAB, 0.45, { accent: OXIDE, accents: 0.24 }));
  for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) {
    const x = gx * 0.44, y = gy * 0.38;
    f.tube(vec(x, y, -1.46), vec(x, y, -1.1), 0.16, 0.16, 10, SOOT, { caps: false, inside: true });
    f.tube(vec(x, y, -1.42), vec(x, y, -1.62), 0.12, 0.02, 10, (gx + gy) & 1 ? OCHRE : RED);
  }
  f.both((s) => f.box(vec(s * 0.96, 0, 0.0), vec(0.14, 0.52, 1.9), STEEL, 0.025));
  f.box(vec(0, 0.84, -0.4), vec(0.65, 0.12, 0.4), AMBER, 0.015);
  return f.done();
}

/** Thermal cutting lance: long focusing aperture flanked by ceramic radiator fins and white-hot plasma conduit. */
export function lance(): Cast {
  const f = new Gun(29);
  f.body([oct(-0.4, 0.48, 0.48), oct(0.2, 0.64, 0.58), oct(1.65, 0.6, 0.54), oct(2.3, 0.45, 0.4)], skin(CERAMIC, 0.46, { accent: GREY, accents: 0.22 }));
  f.tube(vec(0, 0, -0.4), vec(0, 0, -4.4), 0.22, 0.18, 16, GUNMETAL);
  f.tube(vec(0, 0, -4.4), vec(0, 0, -4.7), 0.26, 0.32, 16, COPPER);
  f.tube(vec(0, 0, -4.68), vec(0, 0, -4.72), 0.22, 0.22, 14, AMBER);
  f.both((s) => {
    f.box(vec(s * 0.36, 0, -2.35), vec(0.08, 0.46, 3.6), STEEL, 0.015);
    f.box(vec(s * 0.24, 0, -2.3), vec(0.04, 0.09, 3.4), AMBER, 0);
    for (let i = 0; i < 8; i++) f.box(vec(s * 0.48, 0, -0.8 - i * 0.44), vec(0.18, 0.64, 0.12), i & 1 ? CERAMIC : GUNMETAL, 0.01);
  });
  return f.done();
}

/** Chaining EMP arc discharger: open twin copper prongs, ceramic insulators, and cyan capacitor rings. */
export function arc(): Cast {
  const f = new Gun(31);
  f.body([oct(-0.3, 0.55, 0.5), oct(0.3, 0.68, 0.62), oct(1.4, 0.62, 0.58), oct(2.0, 0.46, 0.44)], skin(GREY, 0.44, { accent: STEEL, accents: 0.22 }));
  f.both((s) => {
    f.tube(vec(s * 0.34, 0, -0.3), vec(s * 0.48, 0, -3.5), 0.11, 0.06, 12, COPPER);
    for (let i = 0; i < 6; i++) {
      const z = -0.7 - i * 0.48;
      f.tube(vec(s * (0.36 + i * 0.02), 0, z), vec(s * (0.36 + i * 0.02), 0, z - 0.14), 0.22, 0.22, 12, i & 1 ? CERAMIC : COLD);
    }
  });
  f.tube(vec(0, 0, -0.2), vec(0, 0, -2.1), 0.15, 0.07, 12, COLD);
  for (const z of [-0.65, -1.35, -2.05]) f.tube(vec(0, 0, z), vec(0, 0, z - 0.09), 0.56, 0.56, 16, STEEL, { caps: false });
  return f.done();
}

/** Heavy wide-bore plasma mortar: stubby containment drum with glowing superheated chamber and magnetic rails. */
export function mortar(): Cast {
  const f = new Gun(37);
  f.body([oct(-0.2, 0.65, 0.65), oct(0.5, 0.82, 0.78), oct(1.5, 0.76, 0.72), oct(2.1, 0.58, 0.55)], skin(OXIDE, 0.46, { accent: OCHRE, accents: 0.22 }));
  f.tube(vec(0, 0, -0.2), vec(0, 0, -2.35), 0.56, 0.62, 20, GUNMETAL, { caps: false });
  f.tube(vec(0, 0, -2.35), vec(0, 0, -1.1), 0.46, 0.42, 18, SOOT, { caps: false, inside: true });
  f.tube(vec(0, 0, -1.12), vec(0, 0, -1.1), 0.42, 0.42, 16, AMBER);
  for (const z of [-0.6, -1.25, -1.9]) f.tube(vec(0, 0, z), vec(0, 0, z - 0.16), 0.68, 0.68, 16, z === -1.25 ? COPPER : STEEL);
  f.both((s) => f.tank(vec(s * 0.76, 0.1, -0.8), vec(s * 0.76, 0.1, 1.25), 0.22, AMBER, STEEL, 12));
  return f.done();
}

/** Precision pulse repeater: sleek twin-stacked long barrels with ventilated shroud and optics rail. */
export function repeater(): Cast {
  const f = new Gun(41);
  f.body([oct(-0.5, 0.38, 0.46), oct(0.15, 0.48, 0.56), oct(1.3, 0.46, 0.52), oct(1.9, 0.36, 0.42)], skin(GREY, 0.38, { accent: CERAMIC, accents: 0.2 }));
  for (const s of [-1, 1]) {
    f.tube(vec(0, s * 0.2, -0.5), vec(0, s * 0.2, -3.55), 0.12, 0.105, 14, STEEL);
    f.tube(vec(0, s * 0.2, -3.55), vec(0, s * 0.2, -3.85), 0.14, 0.13, 14, SOOT);
  }
  f.box(vec(0, 0, -1.9), vec(0.18, 0.58, 2.5), GUNMETAL, 0.02);
  f.box(vec(0, 0, -1.9), vec(0.22, 0.08, 2.2), COLD, 0);
  f.box(vec(0, 0.54, 0.2), vec(0.22, 0.16, 1.1), STEEL, 0.02);
  return f.done();
}

/** Kinetic harpoon bolt-driver: heavy pneumatic frame launching an exposed tungsten spearhead. */
export function harpoon(): Cast {
  const f = new Gun(43);
  f.body([oct(-0.3, 0.52, 0.46), oct(0.25, 0.64, 0.56), oct(1.45, 0.62, 0.54), oct(2.1, 0.48, 0.44)], skin(DRAB, 0.44, { accent: OCHRE, accents: 0.24 }));
  f.both((s) => {
    f.box(vec(s * 0.36, 0, -2.1), vec(0.18, 0.24, 3.6), STEEL, 0.02);
    f.tank(vec(s * 0.58, 0.22, -1.2), vec(s * 0.58, 0.22, 1.3), 0.15, GUNMETAL, STEEL, 10);
  });
  // Exposed tungsten kinetic spear loaded on the slide!
  f.tube(vec(0, 0, 0.4), vec(0, 0, -4.15), 0.12, 0.11, 12, BRASS);
  f.tube(vec(0, 0, -4.15), vec(0, 0, -4.95), 0.18, 0.02, 8, STEEL, { flat: true });
  f.box(vec(0, 0, -3.85), vec(0.54, 0.08, 0.45), OXIDE, 0.01);
  return f.done();
}
