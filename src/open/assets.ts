import * as THREE from 'three/webgpu';
import { float, normalView, normalize, positionViewDirection } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fighter } from '../forge/fighter';
import { arc, flak, harpoon, lance, mine, mineShell, mortar, plate, rail, repeater, rotary, swarm } from '../forge/guns';
import { emitter } from '../forge/hunters';
import { breakUp } from '../forge/shatter';
import type { Piece } from './debris';
import { shapeOf } from '../sim/rockShape';
import { toGeometry, toPieces } from './forged';
import { loadScans, type Scans } from './surface';

type Part = 'flak' | 'rail' | 'mine' | 'rotary' | 'swarm' | 'lance' | 'arc' | 'mortar' | 'repeater' | 'harpoon' | 'mineShell' | 'plate' | 'emitter';
export interface Assets {
  player: THREE.BufferGeometry; playerPieces: Piece[];
  parts: Record<Part, THREE.BufferGeometry>;
  cabin: Record<'cockpit' | 'stick' | 'lever', THREE.BufferGeometry>;
  rock: Scans; metal: Scans;
}

/** Which scan a piece wears, from what the script said it's made of. */
function layerOf(m: THREE.MeshStandardMaterial, name: string): number {
  const { r, b } = m.color, pickOf = (l: number[]) => l[[...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % l.length];
  if (r > b * 2.2) return r > 0.055 ? pickOf([6, 6, 7]) : pickOf([5, 7]);
  if (m.metalness > 0.7) return pickOf([0, 1, 1]);
  return pickOf([2, 3, 0, 2, 7]);
}

/** Lay each flat face out at its true size, so plate looks like plate and nothing is stretched. */
function layOut(g: THREE.BufferGeometry): THREE.BufferAttribute {
  const p = g.getAttribute('position'), nn = g.getAttribute('normal'), out = new Float32Array(p.count * 2), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    n.crossVectors(b.sub(a), c.sub(a)).normalize();
    side.set(0, 1, 0); if (Math.abs(n.y) > 0.9) side.set(1, 0, 0);
    side.cross(n).normalize(); up.crossVectors(n, side);
    // Every flat plate starts somewhere else on the scan, so neighbours differ.
    const flat = n.dot(b.fromBufferAttribute(nn, i)) > 0.999, k = flat ? Math.round(a.dot(n) * 8) * 12.9898 + n.x * 7 + n.z * 13 : 0, s = Math.sin(k) * 437.5, t = Math.cos(k) * 291.3;
    for (let j = 0; j < 3; j++) { a.fromBufferAttribute(p, i + j); out.set([a.dot(side) + s, a.dot(up) + t], (i + j) * 2); }
  }
  return new THREE.BufferAttribute(out, 2);
}

/** Scripted parts arrive as many small meshes with plain materials. One mesh, with the material stored per vertex, is one draw. */
function merge(root: THREE.Object3D): THREE.BufferGeometry {
  const list: THREE.BufferGeometry[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const src = o.geometry as THREE.BufferGeometry, g = (src.index ? src.toNonIndexed() : src.clone()).applyMatrix4(o.matrixWorld), m = o.material as THREE.MeshStandardMaterial;
    const n = g.getAttribute('position').count, c = new Float32Array(n * 3), s = new Float32Array(n * 4), layer = layerOf(m, m.name || o.name), glow = /glow/.test(`${o.name} ${m.name} ${o.parent?.name}`);
    for (let i = 0; i < n; i++) { c.set([m.color.r, m.color.g, m.color.b], i * 3); s.set([m.metalness, m.roughness, Number(glow), layer / 255], i * 4); }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', g.getAttribute('position'));
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    out.setAttribute('normal', g.getAttribute('normal'));
    out.setAttribute('uv', layOut(out));
    out.setAttribute('color', new THREE.BufferAttribute(c, 3));
    out.setAttribute('surf', new THREE.BufferAttribute(s, 4));
    list.push(out);
  });
  return mergeGeometries(list)!;
}

export async function loadAssets(aniso: number): Promise<Assets> {
  const loader = new GLTFLoader(), load = async (n: string) => (await loader.loadAsync(`models/${n}.glb`)).scene;
  const scans = Promise.all([loadScans('rock', aniso), loadScans('metal', aniso)]);
  const [cockpit, stick, lever] = await Promise.all(['cockpit', 'stick', 'lever'].map(load));
  const [rock, metal] = await scans, ship = fighter();
  return {
    rock, metal,
    player: toGeometry(ship), playerPieces: toPieces(breakUp(ship, 12, 3)),
    parts: {
      flak: toGeometry(flak()), rail: toGeometry(rail()), mine: toGeometry(mine()),
      rotary: toGeometry(rotary()), swarm: toGeometry(swarm()), lance: toGeometry(lance()),
      arc: toGeometry(arc()), mortar: toGeometry(mortar()), repeater: toGeometry(repeater()), harpoon: toGeometry(harpoon()),
      mineShell: toGeometry(mineShell()), plate: toGeometry(plate()), emitter: toGeometry(emitter()),
    },
    cabin: { cockpit: merge(cockpit), stick: merge(stick), lever: merge(lever) },
  };
}

export function rockGeometry(variant: number, detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.getAttribute('position'), shape = shapeOf(variant), v = new THREE.Vector3(), n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), t = new THREE.Vector3();
  const normals = g.getAttribute('normal'), e = 1.2 / detail, seen = new Map<string, [number, number, number, number]>();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
    let s = seen.get(key);
    if (!s) {
      // Normals from the shape itself, so light rolls over it smoothly at every level of detail.
      const h = shape(v);
      t.set(0, 1, 0); if (Math.abs(v.y) > 0.9) t.set(1, 0, 0);
      a.crossVectors(t, v).normalize(); b.crossVectors(v, a);
      const at = (dir: THREE.Vector3, k: number, out: THREE.Vector3) => { out.copy(v).addScaledVector(dir, k).normalize(); return out.multiplyScalar(shape(out)); };
      const x0 = at(a, -e, new THREE.Vector3()), y0 = at(b, -e, new THREE.Vector3());
      at(a, e, n).sub(x0); at(b, e, c).sub(y0);
      n.cross(c).normalize();
      seen.set(key, (s = [h, n.x, n.y, n.z]));
    }
    p.setXYZ(i, v.x * s[0], v.y * s[0], v.z * s[0]);
    normals.setXYZ(i, s[1], s[2], s[3]);
  }
  g.deleteAttribute('uv');
  return g;
}

/** Bright only at a grazing angle: thin atmosphere. */
export const limb = (power: number) => float(1).sub(normalize(normalView).dot(positionViewDirection).abs()).pow(power);
