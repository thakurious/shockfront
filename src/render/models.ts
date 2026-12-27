import * as THREE from 'three/webgpu';
import { attribute, color, float, mix, mx_fractal_noise_float, normalView, normalize, positionGeometry, positionViewDirection, smoothstep, time, uniform, vec3, vertexColor } from 'three/tsl';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { Rng } from '../sim/rng';
import type { ModuleKind } from '../sim/types';
import { COL, type RGB } from './palette';

interface Look { at?: [number, number, number]; rot?: [number, number, number]; scale?: [number, number, number]; paint?: RGB; glow?: RGB }

const PAINT = {
  hull: [0.2, 0.22, 0.24] as RGB, dark: [0.045, 0.05, 0.06] as RGB, bone: [0.7, 0.69, 0.64] as RGB,
  rust: [0.36, 0.09, 0.045] as RGB, steel: [0.3, 0.32, 0.34] as RGB,
};

/** One piece of a kitbashed model: geometry plus paint and glow stored per vertex, so a whole ship is one draw. */
function piece(geo: THREE.BufferGeometry, look: Look): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...(look.at ?? [0, 0, 0])),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...(look.rot ?? [0, 0, 0]))),
    new THREE.Vector3(...(look.scale ?? [1, 1, 1])),
  );
  g.applyMatrix4(m);
  const n = g.getAttribute('position').count, paint = look.paint ?? PAINT.hull, glow = look.glow ?? [0, 0, 0];
  const c = new Float32Array(n * 3), e = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c.set(paint, i * 3); e.set(glow, i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('glow', new THREE.BufferAttribute(e, 3));
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

/** A box pinched towards its front, the basic shape of most hull pieces. */
function wedge(w: number, h: number, l: number, frontW = 0.4, frontH = 0.5): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, l, 1, 1, 1), p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getZ(i) < 0) p.setXYZ(i, p.getX(i) * frontW, p.getY(i) * frontH, p.getZ(i));
  return g;
}
const box = (w: number, h: number, l: number) => new THREE.BoxGeometry(w, h, l);
const tube = (r1: number, r2: number, l: number, n = 8) => new THREE.CylinderGeometry(r1, r2, l, n).rotateX(-Math.PI / 2);
const join = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts)!;
const mirror = (f: (s: 1 | -1) => THREE.BufferGeometry[]) => [...f(1), ...f(-1)];

/** Reads a number from the mesh being drawn, so one material serves every ship. */
const perObject = (key: string) => uniform(0).onObjectUpdate(({ object }: { object: THREE.Object3D | null }) => (object?.userData[key] as number) ?? 0);

export function hullMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0.38, roughness: 0.42, vertexColors: true, flatShading: true });
  const heat = perObject('heat'), flash = perObject('flash'), power = perObject('power'), foe = perObject('foe');
  const grime = mx_fractal_noise_float(positionGeometry.mul(1.3), 3).mul(0.5).add(0.85);
  m.colorNode = vertexColor().mul(grime);
  m.roughnessNode = float(0.6).sub(grime.mul(0.25));
  // Cracked parts glow through their seams and pulse, which is the "you can steal this" signal.
  const seams = smoothstep(0.1, 0.0, mx_fractal_noise_float(positionGeometry.mul(1.1).add(4), 3).abs());
  const pulse = time.mul(11).sin().mul(0.35).add(0.75);
  m.emissiveNode = attribute<'vec3'>('glow', 'vec3').mul(power.add(1))
    .add(vec3(2.6, 0.75, 0.16).mul(seams.mul(1.5).add(0.16)).mul(heat).mul(pulse))
    .add(vec3(0.9, 0.8, 0.7).mul(flash).mul(0.22))
    // A thin red edge keeps enemies readable against any part of the sky.
    .add(vec3(...COL.threat).mul(float(1).sub(normalize(normalView).dot(positionViewDirection).abs()).pow(2)).mul(foe).mul(0.1));
  return m;
}

export function playerGeometry(): THREE.BufferGeometry {
  return join([
    piece(wedge(1.7, 1.0, 5.4, 0.18, 0.35), { paint: PAINT.bone }),
    piece(wedge(0.86, 0.62, 2.3, 0.35, 0.3), { at: [0, 0.52, -0.1], paint: [0.02, 0.035, 0.045] }),
    piece(box(0.5, 0.05, 0.08), { at: [0, 0.62, 1.07], glow: [0.35, 1.1, 1.4] }),
    piece(wedge(0.5, 0.2, 3.0, 0.3, 0.6), { at: [0, 0.42, -1.6], paint: PAINT.rust }),
    piece(box(0.34, 0.5, 1.7), { at: [0, 0.6, 1.9], paint: PAINT.steel }),
    piece(box(1.1, 0.7, 1.6), { at: [0, 0.05, 2.5], paint: PAINT.dark }),
    ...mirror((s) => [
      piece(wedge(2.9, 0.16, 2.6, 0.45, 1), { at: [s * 1.9, -0.1, 0.9], rot: [0, s * -0.35, s * -0.16], paint: PAINT.bone }),
      piece(box(0.9, 0.18, 0.5), { at: [s * 2.0, 0.02, 1.3], rot: [0, s * -0.35, s * -0.16], paint: PAINT.rust }),
      piece(tube(0.42, 0.55, 2.6), { at: [s * 1.05, 0, 1.9], paint: PAINT.steel }),
      piece(tube(0.52, 0.5, 0.2, 12), { at: [s * 1.05, 0, 3.2], paint: PAINT.dark }),
      piece(tube(0.24, 0.24, 0.12, 12), { at: [s * 1.05, 0, 3.32], paint: PAINT.dark, glow: [0.12, 0.62, 0.85] }),
      piece(tube(0.1, 0.13, 2.0, 6), { at: [s * 1.1, -0.25, -1.4], paint: PAINT.dark }),
      piece(wedge(0.09, 1.0, 1.5, 1, 0.3), { at: [s * 3.2, 0.1, 1.6], rot: [0, 0, s * -0.3], paint: PAINT.bone }),
      piece(box(0.12, 0.07, 0.5), { at: [s * 3.34, 0.6, 2.1], rot: [0, 0, s * -0.3], glow: [0.5, 1.6, 2] }),
      piece(box(1.7, 0.03, 0.09), { at: [s * 1.9, 0.03, 0.35], rot: [0, s * -0.55, s * -0.16], paint: PAINT.dark }),
    ]),
  ]);
}

export function raiderHull(seed: number): THREE.BufferGeometry {
  const r = new Rng(seed * 977 + 5), sweep = r.range(-0.7, 0.6), droop = r.range(-0.5, 0.55), span = r.range(2.8, 4.3), fins = r.next() < 0.5;
  return join([
    piece(wedge(2.0, 1.5, 4.4, 0.55, 0.5), { at: [0, 0.2, 0.9], paint: PAINT.dark }),
    piece(wedge(1.1, 0.5, 2.6, 0.3, 0.4), { at: [0, 1.05, 0.7], paint: PAINT.rust }),
    piece(new THREE.IcosahedronGeometry(0.42, 0), { at: [0, 0.75, -0.9], paint: PAINT.dark, glow: COL.threat }),
    piece(tube(0.75, 0.55, 0.5, 6), { at: [0, 0.2, 3.3], paint: PAINT.dark, glow: [2.2, 0.55, 0.15] }),
    ...mirror((s) => [
      piece(wedge(span, 0.2, 1.7, 0.6, 0.6), { at: [s * (0.7 + span / 2), 0.1, 1.2], rot: [0, s * sweep, s * droop], paint: PAINT.hull }),
      piece(wedge(0.4, 0.5, 2.8, 0.3, 0.3), { at: [s * (0.6 + span * 0.93), droop * span * 0.85, 1.0 - sweep * span * 0.7], paint: PAINT.rust }),
      ...(fins ? [piece(wedge(0.12, 1.8, 1.4, 1, 0.3), { at: [s * 0.8, 1.2, 2.1], rot: [0, 0, s * -0.4], paint: PAINT.hull })] : []),
    ]),
  ]);
}

export function hulkHull(seed: number): THREE.BufferGeometry {
  const r = new Rng(seed * 577 + 11), parts: THREE.BufferGeometry[] = [];
  parts.push(
    piece(wedge(7.5, 6.5, 20, 0.6, 0.6), { at: [0, 0, 2], paint: PAINT.dark }),
    piece(wedge(5.5, 3, 9, 0.5, 0.6), { at: [0, 3.2, 5], paint: PAINT.hull }),
    piece(box(1.6, 0.35, 0.3), { at: [0, 3.6, 0.2], glow: COL.threat }),
    piece(tube(2.4, 2.4, 1.2, 6), { at: [0, 0, 0.6], rot: [0, Math.PI / 2, 0], scale: [1, 1, 1], paint: PAINT.dark, glow: [0.5, 0.1, 0.03] }),
  );
  parts.push(...mirror((s) => [
    piece(wedge(3.4, 3.6, 10, 0.7, 0.7), { at: [s * 5.2, -0.6, 5.5], paint: PAINT.hull }),
    piece(tube(1.5, 1.2, 1, 8), { at: [s * 5.2, -0.6, 11], paint: PAINT.dark, glow: [2.2, 0.6, 0.18] }),
    piece(box(2.2, 0.5, 1.2), { at: [s * 5.6, 0, -1], paint: PAINT.steel }),
    piece(wedge(0.5, 5, 5, 1, 0.35), { at: [s * 3.4, 5, 8.5], rot: [0, 0, s * -0.45], paint: PAINT.rust }),
  ]));
  // Scattered plating, vents and masts: cheap detail that sells the size.
  for (let i = 0; i < 46; i++) {
    const s = r.next() < 0.5 ? 1 : -1, z = r.range(-6, 11), top = r.next() < 0.5, lit = r.next() < 0.18;
    parts.push(piece(box(r.range(0.3, 1.8), r.range(0.2, 0.8), r.range(0.4, 2.4)), {
      at: top ? [s * r.range(0.3, 3), (r.next() < 0.5 ? 1 : -1) * r.range(2.5, 3.3) * (0.7 + z * 0.028), z] : [s * r.range(3, 3.8) * (0.7 + z * 0.028), r.range(-2.4, 2.4), z],
      paint: [PAINT.hull, PAINT.steel, PAINT.dark, PAINT.rust][r.int(4)], glow: lit ? [1.2, 0.5, 0.2] : undefined,
    }));
  }
  return join(parts);
}

export function moduleGeometry(kind: Exclude<ModuleKind, 'core' | 'emitter'>): THREE.BufferGeometry {
  const c = kind === 'plate' ? COL.threat : COL[kind];
  switch (kind) {
    case 'flak': return join([
      piece(box(1.5, 1.1, 1.8), { at: [0, 0, 0.5], paint: PAINT.steel }),
      ...[[-0.38, 0.3], [0.38, 0.3], [-0.38, -0.3], [0.38, -0.3]].flatMap(([x, y]) => [
        piece(tube(0.3, 0.26, 1.8, 7), { at: [x, y, -0.9], paint: PAINT.dark }),
        piece(tube(0.22, 0.22, 0.12, 7), { at: [x, y, -1.82], glow: c }),
      ]),
      piece(box(1.6, 0.16, 0.5), { at: [0, 0.6, 0.5], glow: c }),
    ]);
    case 'rail': return join([
      piece(box(1.8, 1.8, 3), { at: [0, 0, 1.6], paint: PAINT.steel }),
      ...mirror((s) => [
        piece(box(0.4, 1.0, 7.4), { at: [s * 0.62, 0, -2.6], paint: PAINT.dark }),
        piece(box(0.1, 0.24, 6.8), { at: [s * 0.4, 0, -2.6], glow: c }),
      ]),
      ...[-0.6, -2.6, -4.6].map((z) => piece(new THREE.TorusGeometry(0.95, 0.16, 5, 8), { at: [0, 0, z], paint: PAINT.steel })),
    ]);
    case 'mine': return join([
      piece(tube(1.5, 1.5, 1.6, 8), { rot: [Math.PI / 2, 0, 0], paint: PAINT.steel }),
      piece(new THREE.IcosahedronGeometry(1.0, 1), { at: [0, -0.9, 0], paint: PAINT.dark, glow: c }),
      ...[0, 1, 2, 3].map((i) => piece(box(0.4, 1.9, 0.7), { at: [Math.cos(i * 1.571) * 1.6, -0.5, Math.sin(i * 1.571) * 1.6], rot: [0, -i * 1.571, 0.25], paint: PAINT.dark })),
    ]);
    case 'plate': return join([
      piece(wedge(1.3, 6.2, 8, 0.8, 0.65), { paint: PAINT.rust }),
      piece(box(1.5, 0.5, 6), { at: [0, 1.6, 0.4], paint: PAINT.steel }),
      piece(box(1.5, 0.5, 6), { at: [0, -1.6, 0.4], paint: PAINT.steel }),
      piece(box(1.5, 0.14, 4), { at: [0, 0, 0.6], glow: [0.9, 0.2, 0.08] }),
    ]);
    default: return join([
      piece(box(1.4, 1.0, 2.2), { at: [0, 0, 0.4], paint: PAINT.steel }),
      piece(tube(0.28, 0.24, 3.2, 8), { at: [0, 0, -1.6], paint: PAINT.dark }),
      piece(box(1.5, 0.16, 0.6), { at: [0, 0.58, 0.4], glow: c }),
    ]);
  }
}

/** A jump ring: a cradle of heavy segments around an opening 48 units across. Faces along Z. */
export function gateGeometry(radius: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [], n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a), rot: [number, number, number] = [0, 0, a], big = i % 2 === 0, at = (r: number, z = 0): [number, number, number] => [x * r, y * r, z];
    parts.push(
      piece(box(big ? 4.6 : 3, radius * 0.4, big ? 7 : 4.5), { at: at(radius + 3.4), rot, paint: big ? PAINT.hull : PAINT.dark }),
      piece(box(0.35, radius * 0.32, 1.1), { at: at(radius + 0.9), rot, glow: [0.4, 1.3, 1.6] }),
    );
    if (big) parts.push(
      piece(box(5.5, 2.4, 3), { at: at(radius + 7.5), rot, paint: PAINT.rust }),
      piece(box(1.1, 4, 9), { at: at(radius + 5.4), rot, paint: PAINT.steel }),
    );
  }
  return join(parts);
}

export function chunkGeometry(): THREE.BufferGeometry {
  const r = new Rng(3), parts = [piece(wedge(1.5, 0.8, 1.7, 0.5, 0.7), { paint: PAINT.hull })];
  for (let i = 0; i < 6; i++) parts.push(piece(box(r.range(0.1, 0.9), r.range(0.1, 0.5), r.range(0.3, 1.8)), {
    at: [r.range(-0.6, 0.6), r.range(-0.4, 0.4), r.range(-0.6, 0.6)], rot: [r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)],
    paint: [PAINT.steel, PAINT.rust, PAINT.dark][r.int(3)],
  }));
  return join(parts);
}

/** Lumpy, cratered rock with unit radius. */
export function rockGeometry(seed: number): THREE.BufferGeometry {
  const noise = new ImprovedNoise(), r = new Rng(seed * 31 + 7);
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 17);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const p = g.getAttribute('position'), v = new THREE.Vector3(), o = seed * 17.3;
  const craters = Array.from({ length: 9 }, () => ({ d: new THREE.Vector3(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)).normalize(), s: r.range(0.16, 0.5) }));
  const stretch = new THREE.Vector3(r.range(0.85, 1), r.range(0.72, 0.95), r.range(0.85, 1));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let h = 0.9;
    for (let k = 0, f = 1.4, a = 0.17; k < 5; k++, f *= 2.05, a *= 0.5) h += (k > 1 ? Math.abs(noise.noise(v.x * f + o, v.y * f, v.z * f)) - 0.25 : noise.noise(v.x * f + o, v.y * f, v.z * f)) * a * 1.5;
    for (const c of craters) {
      const x = v.angleTo(c.d) / c.s;
      if (x < 1.25) h += (x < 1 ? (x * x - 1) * 0.17 : (1.25 - x) * 0.1) * c.s;
    }
    v.multiplyScalar(h).multiply(stretch);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export function rockMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.96, metalness: 0.05 });
  const n = mx_fractal_noise_float(positionGeometry.mul(3.4), 5), fine = mx_fractal_noise_float(positionGeometry.mul(11), 4);
  m.colorNode = mix(color(0x3a3a3c), color(0x8d8882), smoothstep(-0.45, 0.5, n)).mul(fine.mul(0.3).add(0.9));
  return m;
}
