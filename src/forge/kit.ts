import { Matrix4, Quaternion, Vector3 } from 'three';
import { Rng } from '../sim/rng';

/** What a surface is made of. `layer` picks one of the scanned metals; `glow` makes it a lamp. */
export interface Paint { c: readonly [number, number, number]; metal: number; rough: number; layer: number; glow?: number }
/** Finished geometry as plain arrays, so it can cross from a worker. */
export interface Cast { position: Float32Array; normal: Int8Array; uv: Float32Array; color: Uint8Array; surf: Uint8Array }

export interface Cladding {
  /** Rough plate size. */
  size: number;
  /** How far plates stand off the frame, how wide the seams are, how much their edges are cut back. */
  lift: number; gap: number; bevel: number;
  paint: Paint;
  under: Paint;
  /** Chance of a plate in a second colour, of a louvred vent, of a hatch on top, of an open bay full of machinery. */
  accent?: Paint; accents?: number; vents?: number; hatches?: number; bays?: number;
  /** Rows of lit windows. */
  windows?: number; lamp?: Paint;
  /** 0 where the hull is whole, 1 where it's gone. */
  hole?: (p: Vector3) => number;
}

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const EDGE = { metal: 0.35, rough: 0.55 };
export const vec = (x: number, y: number, z: number) => new Vector3(x, y, z);
export const lerp3 = (a: Vector3, b: Vector3, t: number) => new Vector3().lerpVectors(a, b, t);
const shade = (p: Paint, k: number, more: Partial<Paint> = {}): Paint => ({ ...p, ...more, c: [Math.min(1, p.c[0] * k), Math.min(1, p.c[1] * k), Math.min(1, p.c[2] * k)] });

/**
 * A workbench for building machines out of simple solids: plates with cut edges, lofted hulls, tubes, girders.
 * Everything flat gets its true size on the scans, so nothing is ever stretched.
 */
export class Forge {
  readonly r: Rng;
  private readonly m = new Matrix4();
  private readonly stack: Matrix4[] = [];
  private cap = 3000;
  private n = 0;
  private pos = new Float32Array(9000);
  private nor = new Int8Array(12000);
  private uvs = new Float32Array(6000);
  private col = new Uint8Array(12000);
  private srf = new Uint8Array(12000);

  /** Places worth remembering, such as where a flame starts: x, y, z, and how wide. */
  readonly marks: number[] = [];

  constructor(seed: number) { this.r = new Rng(seed); }
  mark(p: Vector3, wide: number) { const q = p.clone().applyMatrix4(this.m); this.marks.push(q.x, q.y, q.z, wide); }
  get tris() { return this.n / 3; }

  /** Work in a turned and moved frame for a while. */
  at(pos: Vector3, turn: Quaternion | null, work: () => void, scale: Vector3 | number = 1) {
    this.stack.push(this.m.clone());
    this.m.multiply(new Matrix4().compose(pos, turn ?? new Quaternion(), typeof scale === 'number' ? new Vector3(scale, scale, scale) : scale));
    work();
    this.m.copy(this.stack.pop()!);
  }
  /** The same thing on both sides. */
  both(work: (side: 1 | -1) => void) { work(1); work(-1); }

  private grow() {
    this.cap *= 2;
    const up = <T extends Float32Array | Int8Array | Uint8Array>(a: T, k: number): T => { const b = new (a.constructor as new (n: number) => T)(this.cap * k); b.set(a as never); return b; };
    this.pos = up(this.pos, 3); this.nor = up(this.nor, 4); this.uvs = up(this.uvs, 2); this.col = up(this.col, 4); this.srf = up(this.srf, 4);
  }
  private vertex(p: Vector3, n: Vector3, u: number, v: number, t: Paint) {
    if (this.n >= this.cap) this.grow();
    const i = this.n++;
    this.pos.set([p.x, p.y, p.z], i * 3); this.uvs.set([u, v], i * 2);
    this.nor.set([n.x * 127, n.y * 127, n.z * 127, 0], i * 4);
    this.col.set([t.c[0] * 255, t.c[1] * 255, t.c[2] * 255, 255], i * 4);
    this.srf.set([t.metal * 255, t.rough * 255, (t.glow ?? 0) * 255, t.layer], i * 4);
  }

  /** One flat convex face. `out` says roughly which way it should look. */
  face(pts: Vector3[], paint: Paint, out?: Vector3) {
    const q = pts.map((p) => p.clone().applyMatrix4(this.m)), n = new Vector3(), a = new Vector3(), b = new Vector3();
    for (let i = 1; i < q.length - 1; i++) n.add(a.subVectors(q[i], q[0]).cross(b.subVectors(q[i + 1], q[0])));
    if (n.lengthSq() < 1e-14) return;
    n.normalize();
    if (out && n.dot(a.copy(out).transformDirection(this.m)) < 0) { q.reverse(); n.negate(); }
    const side = new Vector3().crossVectors(Math.abs(n.y) > 0.9 ? X : Y, n).normalize(), up = new Vector3().crossVectors(n, side), s = this.r.next() * 400, t = this.r.next() * 400;
    for (let i = 1; i < q.length - 1; i++) for (const p of [q[0], q[i], q[i + 1]]) this.vertex(p, n, p.dot(side) + s, p.dot(up) + t, paint);
  }

  /** A plate standing on a flat or gently bent patch, corners given in order round it, with its edges cut back. */
  plate(pts: Vector3[], n: Vector3, lift: number, bevel: number, paint: Paint) {
    const mid = pts.reduce((a, p) => a.add(p), new Vector3()).divideScalar(pts.length);
    const top = pts.map((p, i) => {
      const e1 = new Vector3().subVectors(pts[(i + 1) % pts.length], p).normalize(), e2 = new Vector3().subVectors(pts[(i + pts.length - 1) % pts.length], p).normalize(), inn = e1.add(e2), k = inn.length();
      if (k < 0.05) inn.subVectors(mid, p).normalize(); else inn.divideScalar(k);
      return p.clone().addScaledVector(inn, Math.min(bevel * 1.41, p.distanceTo(mid) * 0.5)).addScaledVector(n, lift);
    });
    this.face(top, paint, n);
    // Edges take the knocks: paint goes there first.
    const worn = shade(paint, 1.25, paint.glow ? {} : EDGE);
    for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length, o = new Vector3().addVectors(pts[i], pts[j]).multiplyScalar(0.5).sub(mid).addScaledVector(n, lift); this.face([pts[i], pts[j], top[j], top[i]], worn, o); }
  }

  /** A box with its edges cut back. */
  box(c: Vector3, size: Vector3, paint: Paint, bevel = Math.min(size.x, size.y, size.z) * 0.12) {
    const h = size.clone().multiplyScalar(0.5), worn = shade(paint, 1.2, paint.glow ? {} : EDGE), s = [-1, 1];
    const p = (x: number, y: number, z: number, cut: 0 | 1 | 2) => new Vector3(c.x + x * (h.x - (cut === 0 ? 0 : bevel)), c.y + y * (h.y - (cut === 1 ? 0 : bevel)), c.z + z * (h.z - (cut === 2 ? 0 : bevel)));
    for (const a of s) {
      this.face([p(a, -1, -1, 0), p(a, 1, -1, 0), p(a, 1, 1, 0), p(a, -1, 1, 0)], paint, X.clone().multiplyScalar(a));
      this.face([p(-1, a, -1, 1), p(1, a, -1, 1), p(1, a, 1, 1), p(-1, a, 1, 1)], paint, Y.clone().multiplyScalar(a));
      this.face([p(-1, -1, a, 2), p(1, -1, a, 2), p(1, 1, a, 2), p(-1, 1, a, 2)], paint, Z.clone().multiplyScalar(a));
      if (bevel > 0) for (const b of s) {
        this.face([p(a, b, -1, 0), p(a, b, 1, 0), p(a, b, 1, 1), p(a, b, -1, 1)], worn, vec(a, b, 0));
        this.face([p(a, -1, b, 0), p(a, 1, b, 0), p(a, 1, b, 2), p(a, -1, b, 2)], worn, vec(a, 0, b));
        this.face([p(-1, a, b, 1), p(1, a, b, 1), p(1, a, b, 2), p(-1, a, b, 2)], worn, vec(0, a, b));
        for (const d of s) this.face([p(a, b, d, 0), p(a, b, d, 1), p(a, b, d, 2)], worn, vec(a, b, d));
      }
    }
  }

  /** A round bar, pipe, cone or barrel between two points. */
  tube(a: Vector3, b: Vector3, r0: number, r1: number, sides: number, paint: Paint, o: { caps?: boolean; flat?: boolean; inside?: boolean } = {}) {
    const w = new Vector3().subVectors(b, a), long = w.length(); w.normalize();
    const u = new Vector3().crossVectors(Math.abs(w.y) > 0.9 ? X : Y, w).normalize(), t = new Vector3().crossVectors(w, u), lean = (r0 - r1) / long, sg = o.inside ? -1 : 1, off = this.r.next() * 100;
    const ring = Array.from({ length: sides + 1 }, (_, i) => { const k = (i / sides) * Math.PI * 2; return new Vector3().addScaledVector(u, Math.cos(k)).addScaledVector(t, Math.sin(k)); });
    for (let i = 0; i < sides; i++) {
      const d0 = ring[i], d1 = ring[i + 1], pts = [a.clone().addScaledVector(d0, r0), a.clone().addScaledVector(d1, r0), b.clone().addScaledVector(d1, r1), b.clone().addScaledVector(d0, r1)];
      if (o.flat) { this.face(pts, paint, d0.clone().add(d1).multiplyScalar(sg)); continue; }
      const q = pts.map((p) => p.applyMatrix4(this.m)), n = [d0, d1, d1, d0].map((d) => d.clone().addScaledVector(w, lean).multiplyScalar(sg).transformDirection(this.m));
      const s = Math.max(r0, r1) * (Math.PI * 2) / sides, uv = [[i * s, 0], [(i + 1) * s, 0], [(i + 1) * s, long], [i * s, long]];
      for (const k of o.inside ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) this.vertex(q[k], n[k], uv[k][0] + off, uv[k][1] + off, paint);
    }
    if (o.caps !== false) { if (r0 > 0) this.face(ring.slice(0, -1).map((d) => a.clone().addScaledVector(d, r0)), paint, w.clone().negate()); if (r1 > 0) this.face(ring.slice(0, -1).map((d) => b.clone().addScaledVector(d, r1)), paint, w); }
  }

  /** Tank with rounded ends and straps round it. */
  tank(a: Vector3, b: Vector3, r: number, paint: Paint, band: Paint, sides = 16) {
    const w = new Vector3().subVectors(b, a), long = w.length(); w.normalize();
    this.tube(a, b, r, r, sides, paint, { caps: false });
    for (const [p, s] of [[a, -1], [b, 1]] as const) { let last = r, z = 0; for (const k of [0.45, 0.8, 1]) { const rr = r * Math.sqrt(1 - k * k * 0.96), zz = r * 0.55 * k; this.tube(p.clone().addScaledVector(w, z * s), p.clone().addScaledVector(w, zz * s), last, rr, sides, paint, { caps: k === 1 }); last = rr; z = zz; } }
    const n = Math.max(2, Math.round(long / (r * 1.6)));
    for (let i = 0; i <= n; i++) { const p = a.clone().addScaledVector(w, (i / n) * long * 0.92 + long * 0.04); this.tube(p.clone().addScaledVector(w, -r * 0.05), p.clone().addScaledVector(w, r * 0.05), r * 1.05, r * 1.05, sides, band); }
  }

  /** Square girder: four rails and the lattice between them. */
  truss(a: Vector3, b: Vector3, wide: number, paint: Paint, o: { bar?: number; bay?: number; keep?: (p: Vector3) => boolean } = {}) {
    const w = new Vector3().subVectors(b, a), long = w.length(); w.normalize();
    const u = new Vector3().crossVectors(Math.abs(w.y) > 0.9 ? X : Y, w).normalize(), t = new Vector3().crossVectors(w, u), bar = o.bar ?? wide * 0.07, n = Math.max(1, Math.round(long / (o.bay ?? wide))), h = wide / 2;
    const c = (i: number, k: number) => a.clone().addScaledVector(w, (i / n) * long).addScaledVector(u, [h, -h, -h, h][k & 3]).addScaledVector(t, [h, h, -h, -h][k & 3]);
    const ok = (p: Vector3) => !o.keep || o.keep(p);
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
      const p = c(i, k), q = c(i + 1, k);
      if (!ok(lerp3(p, q, 0.5))) continue;
      this.tube(p, q, bar, bar, 4, paint, { caps: false, flat: true });
      this.tube(p, c(i, k + 1), bar * 0.7, bar * 0.7, 4, paint, { caps: false, flat: true });
      this.tube(i & 1 ? p : q, i & 1 ? c(i + 1, k + 1) : c(i, k + 1), bar * 0.6, bar * 0.6, 4, paint, { caps: false, flat: true });
    }
  }

  /**
   * Skin a four-cornered patch the way a shipyard would: cut it into uneven plates, each standing slightly proud of the dark
   * frame below it, some of them vents, hatches, windows or open bays.
   */
  clad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, out: Vector3, o: Cladding) {
    const n = new Vector3().subVectors(c, a).cross(new Vector3().subVectors(d, b)).normalize();
    if (n.lengthSq() < 0.5) return;
    if (n.dot(out) < 0) n.negate();
    const P = (u: number, v: number) => lerp3(lerp3(a, b, u), lerp3(d, c, u), v), r = this.r;
    const lu = (a.distanceTo(b) + d.distanceTo(c)) / 2, lv = (a.distanceTo(d) + b.distanceTo(c)) / 2;
    if (lu < 1e-4 || lv < 1e-4) return;
    if (!o.hole) this.face([a, b, c, d], o.under, n);
    const cut = (u0: number, v0: number, u1: number, v1: number, deep: number) => {
      const w = (u1 - u0) * lu, h = (v1 - v0) * lv, long = Math.max(w, h), size = o.size * r.range(0.8, 1.7);
      if (long > size && deep < 9) {
        const k = r.range(0.34, 0.66);
        if (w > h) { const m = u0 + (u1 - u0) * k; cut(u0, v0, m, v1, deep + 1); cut(m, v0, u1, v1, deep + 1); } else { const m = v0 + (v1 - v0) * k; cut(u0, v0, u1, m, deep + 1); cut(u0, m, u1, v1, deep + 1); }
        return;
      }
      this.leaf(P, u0, v0, u1, v1, w, h, n, o);
    };
    cut(0, 0, 1, 1, 0);
  }

  private leaf(P: (u: number, v: number) => Vector3, u0: number, v0: number, u1: number, v1: number, w: number, h: number, n: Vector3, o: Cladding) {
    const r = this.r, gu = Math.min(0.2, o.gap / 2 / w) * (u1 - u0), gv = Math.min(0.2, o.gap / 2 / h) * (v1 - v0), mid = P((u0 + u1) / 2, (v0 + v1) / 2), gone = o.hole?.(mid) ?? 0;
    const patch = (k = 0) => [P(u0 + gu + (u1 - u0) * k, v0 + gv + (v1 - v0) * k), P(u1 - gu - (u1 - u0) * k, v0 + gv + (v1 - v0) * k), P(u1 - gu - (u1 - u0) * k, v1 - gv - (v1 - v0) * k), P(u0 + gu + (u1 - u0) * k, v1 - gv - (v1 - v0) * k)];
    if (o.hole) {
      if (gone > r.range(0.55, 1)) return;
      const back = [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)];
      this.face(back, o.under, n); this.face(back.map((p) => p.clone().addScaledVector(n, -o.lift * 0.5)), o.under, n.clone().negate());
      if (gone > r.range(0.15, 0.6)) return;
    }
    const roll = r.next(), least = Math.min(w, h), tone = 0.86 + r.next() * 0.24;
    let edge = 0;
    const is = (k = 0) => (edge += k) > roll;
    if (least > o.gap * 5 && is(o.bays ?? 0)) { this.bay(patch(0.06), n, least, o); return; }
    if (least > o.gap * 5 && is(o.vents ?? 0)) {
      const k = Math.max(3, Math.min(8, Math.round(h / (least * 0.22)))), dark = shade(o.under, 1.6);
      for (let i = 0; i < k; i++) { const a = v0 + gv + (v1 - v0 - 2 * gv) * (i / k), b = v0 + gv + (v1 - v0 - 2 * gv) * ((i + 0.62) / k), p = [P(u0 + gu, a), P(u1 - gu, a), P(u1 - gu, b), P(u0 + gu, b)]; this.face([p[0], p[1], p[2].addScaledVector(n, o.lift * 1.5), p[3].addScaledVector(n, o.lift * 1.5)], dark, n); }
      return;
    }
    const paint = shade(is(o.accents ?? 0) && o.accent ? o.accent : o.paint, tone, { rough: Math.min(1, o.paint.rough + r.range(-0.06, 0.08)) }), lift = o.lift * r.range(0.75, 1.3);
    this.plate(patch(), n, lift, o.bevel, paint);
    if (r.next() < (o.windows ?? 0) && o.lamp) {
      const rows = Math.max(1, Math.round(h / (o.size * 0.28))), cols = Math.max(2, Math.round(w / (o.size * 0.13)));
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { if (r.next() < 0.45) continue; const a = u0 + (u1 - u0) * (0.12 + 0.76 * j / cols), b = v0 + (v1 - v0) * (0.2 + 0.6 * (i + 0.3) / rows), du = (u1 - u0) * 0.76 / cols * 0.45, dv = (v1 - v0) * 0.6 / rows * 0.22; this.face([P(a, b), P(a + du, b), P(a + du, b + dv), P(a, b + dv)].map((p) => p.addScaledVector(n, lift * 1.06)), o.lamp, n); }
    } else if (least > o.gap * 6 && r.next() < (o.hatches ?? 0)) {
      this.plate(patch(r.range(0.16, 0.3)).map((p) => p.addScaledVector(n, lift)), n, lift * 0.8, o.bevel * 0.8, shade(paint, r.range(0.75, 1.1)));
    }
  }

  /** An opening with the works showing: pipes, boxes, a couple of tanks. */
  private bay(p: Vector3[], n: Vector3, least: number, o: Cladding) {
    const r = this.r, u = new Vector3().subVectors(p[1], p[0]), v = new Vector3().subVectors(p[3], p[0]), w = u.length(), h = v.length();
    u.normalize(); v.normalize();
    const at = (a: number, b: number, k: number) => p[0].clone().addScaledVector(u, a * w).addScaledVector(v, b * h).addScaledVector(n, k), metal: Paint = { c: [0.16, 0.155, 0.15], metal: 0.8, rough: 0.5, layer: 1 };
    const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(u, v, new Vector3().crossVectors(u, v)));
    for (let i = 0, k = 2 + r.int(3); i < k; i++) { const b = (i + 0.5) / k; this.tube(at(0.03, b, o.lift), at(0.97, b, o.lift), least * 0.04, least * 0.04, 6, metal, { caps: false }); }
    for (let i = 0, k = 3 + r.int(4); i < k; i++) { const s = least * r.range(0.12, 0.34); this.at(at(r.range(0.15, 0.85), r.range(0.15, 0.85), o.lift * 0.8), turn, () => this.box(new Vector3(), vec(s * r.range(0.7, 1.6), s, Math.min(s, o.lift * 4)), shade(metal, r.range(0.6, 1.5)), s * 0.1)); }
  }

  /** Skin a hull given as rings of the same number of corners, front to back. */
  loft(rings: Vector3[][], o: (side: number, bay: number) => Cladding | null) {
    for (let i = 0; i + 1 < rings.length; i++) {
      const A = rings[i], B = rings[i + 1], mid = [...A, ...B].reduce((s, p) => s.add(p), new Vector3()).divideScalar(A.length * 2);
      for (let k = 0; k < A.length; k++) {
        const j = (k + 1) % A.length, c = o(k, i);
        if (c) this.clad(A[k], A[j], B[j], B[k], new Vector3().addVectors(A[k], A[j]).add(B[k]).add(B[j]).multiplyScalar(0.25).sub(mid), c);
      }
    }
  }

  done(): Cast {
    const n = this.n;
    return { position: this.pos.slice(0, n * 3), normal: this.nor.slice(0, n * 4), uv: this.uvs.slice(0, n * 2), color: this.col.slice(0, n * 4), surf: this.srf.slice(0, n * 4) };
  }
}

/** The same thing from far off: only its largest triangles, a share of them. */
export function far(c: Cast, share: number): Cast {
  const n = c.position.length / 9, area = new Float32Array(n), a = new Vector3(), b = new Vector3(), d = new Vector3(), p = c.position;
  for (let i = 0; i < n; i++) { const o = i * 9; a.set(p[o], p[o + 1], p[o + 2]); b.set(p[o + 3], p[o + 4], p[o + 5]).sub(a); d.set(p[o + 6], p[o + 7], p[o + 8]).sub(a); area[i] = b.cross(d).lengthSq() * (c.surf[i * 12 + 2] ? 30 : 1); }
  const keep = [...area.keys()].sort((x, y) => area[y] - area[x]).slice(0, Math.max(200, Math.round(n * share)));
  const take = <T extends Float32Array | Int8Array | Uint8Array>(src: T, k: number): T => { const out = new (src.constructor as new (n: number) => T)(keep.length * 3 * k); keep.forEach((t, i) => out.set(src.subarray(t * 3 * k, (t + 1) * 3 * k) as never, i * 3 * k)); return out; };
  return { position: take(c.position, 3), normal: take(c.normal, 4), uv: take(c.uv, 2), color: take(c.color, 4), surf: take(c.surf, 4) };
}
