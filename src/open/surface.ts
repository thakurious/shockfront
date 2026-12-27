import * as THREE from 'three/webgpu';
import { attribute, cross, float, mix, normalGeometry, normalMap, normalView, normalize, positionGeometry, positionView, positionViewDirection, smoothstep, texture, texture3D, time, transformNormalToView, uniform, uv, vec3, vertexColor } from 'three/tsl';

type V3 = THREE.Node<'vec3'>;
type F = THREE.Node<'float'>;
type Noise = THREE.Storage3DTexture;
const tri = (noise: Noise, p: V3) => texture3D(noise, p, 0);
export const perObject = (key: string) => uniform(0).onObjectUpdate(({ object }: { object: THREE.Object3D | null }) => (object?.userData[key] as number) ?? 0);

/** Photographed materials, one per layer. `look` is colour and height, `feel` is surface slope, roughness and crevice shade. */
export interface Scans { look: THREE.DataArrayTexture; feel: THREE.DataArrayTexture }

export async function loadScans(name: string, aniso: number): Promise<Scans> {
  const px = async (k: string) => {
    const pic = await createImageBitmap(await (await fetch(`tex/${name}_${k}.webp`)).blob(), { colorSpaceConversion: 'none' });
    const c = new OffscreenCanvas(pic.width, pic.height), x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(pic, 0, 0);
    return x.getImageData(0, 0, pic.width, pic.height);
  };
  const [c, n, m] = await Promise.all(['c', 'n', 'm'].map(px)), a = new Uint8Array(c.data), b = new Uint8Array(n.data);
  for (let i = 0; i < a.length; i += 4) { a[i + 3] = m.data[i]; b[i + 3] = m.data[i + 1]; }
  const make = (d: Uint8Array<ArrayBuffer>, space: string) => {
    const t = new THREE.DataArrayTexture(d, c.width, c.width, c.height / c.width);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = aniso; t.colorSpace = space as never; t.needsUpdate = true;
    return t;
  };
  return { look: make(a, THREE.SRGBColorSpace), feel: make(b, THREE.NoColorSpace) };
}

const pick = (t: THREE.Texture, at: THREE.Node<'vec2'>, layer: F) => texture(t, at).depth(layer.add(0.5).toInt());

/** A scan wrapped round any shape from three sides. `bend` is how far the surface leans, in the shape's own space. */
function wrap(s: Scans, layer: F, p: V3, n: V3) {
  const w = n.abs().pow(vec3(5)).toVar(), k = w.div(w.x.add(w.y).add(w.z)).toVar();
  const ux = p.zy, uy = p.xz, uz = p.xy;
  const look = pick(s.look, ux, layer).mul(k.x).add(pick(s.look, uy, layer).mul(k.y)).add(pick(s.look, uz, layer).mul(k.z)).toVar();
  const fx = pick(s.feel, ux, layer).toVar(), fy = pick(s.feel, uy, layer).toVar(), fz = pick(s.feel, uz, layer).toVar();
  const tx = fx.xy.mul(2).sub(1).mul(k.x), ty = fy.xy.mul(2).sub(1).mul(k.y), tz = fz.xy.mul(2).sub(1).mul(k.z);
  const bend = vec3(ty.x.add(tz.x), tx.y.add(tz.y), tx.x.add(ty.y)).toVar();
  const rest = fx.zw.mul(k.x).add(fy.zw.mul(k.y)).add(fz.zw.mul(k.z)).toVar();
  return { rgb: look.xyz as unknown as V3, height: look.w as unknown as F, bend: bend as unknown as V3, rough: rest.x as unknown as F, ao: rest.y as unknown as F };
}

const turn = (q: THREE.Node<'vec4'>, a: V3) => a.add(cross(q.xyz, cross(q.xyz, a).add(a.mul(q.w))).mul(2)) as unknown as V3;

/** Heat, hits and damage on top of any finished material. Only broken parts glow, and only through their cracks. */
function wear(noise: Noise, scale: number) {
  const heat = perObject('heat'), flash = perObject('flash');
  const n = tri(noise, positionGeometry.mul(scale)), fine = tri(noise, positionGeometry.mul(scale * 4.3));
  const seam = n.z.mul(0.72).add(fine.z.mul(0.3)).clamp(0, 1).pow(22).mul(smoothstep(0.42, 0.75, tri(noise, positionGeometry.mul(scale * 0.31)).x.add(heat.mul(0.12))));
  const flicker = tri(noise, vec3(time.mul(0.31), 0.2, 0.7)).x.mul(0.8).add(0.5);
  return vec3(3.2, 0.72, 0.1).mul(seam.mul(3).add(0.008)).mul(heat).mul(flicker).add(vec3(0.9, 0.75, 0.6).mul(flash).mul(0.1));
}

/** Scripted hardware. The script says what each piece is made of; the scans say what that looks like after years of use. */
export function partMaterial(noise: Noise, scans: Scans, size: number, lamp = 3, worn = 1, chips = 1): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial(), surf = attribute<'vec4'>('surf', 'vec4'), at = uv().div(size), p = positionGeometry.div(size), layer = surf.w.mul(255).round() as unknown as F;
  const a = pick(scans.look, at, layer).toVar(), an = pick(scans.feel, at, layer).toVar(), near = at.mul(5.7).add(0.37);
  const b = pick(scans.look, near, float(1)).toVar(), bn = pick(scans.feel, near, float(1)).toVar();
  const rust = pick(scans.look, at.mul(1.31).add(0.6), float(5)).toVar();
  const broad = tri(noise, p.mul(0.13)), mid = tri(noise, p.mul(0.83).add(0.3)), fine = tri(noise, p.mul(4.1).add(0.7));
  const tint = vertexColor().xyz as unknown as V3;
  const rusty = smoothstep(0.52, 0.72, broad.x.mul(0.5).add(mid.x.mul(0.35)).add(rust.w.mul(0.2))).mul(worn).toVar();
  const bare = smoothstep(0.55, 0.85, mid.y.mul(0.5).add(fine.y.mul(0.28)).add(a.w.mul(0.3))).mul(chips).toVar();
  const soot = smoothstep(0.55, 0.8, broad.y.mul(0.75).add(mid.z.mul(0.35))).mul(worn).toVar();
  const painted = tint.mul(a.xyz.mul(4.8).add(0.16)).mul(b.xyz.mul(2.1).add(0.58));
  const coat = mix(mix(painted, a.xyz.mul(b.xyz.mul(2).add(0.5)).mul(0.46), bare.mul(0.42)), rust.xyz.mul(vec3(0.62, 0.46, 0.38)), rusty.mul(0.62));
  m.colorNode = mix(coat, vec3(0.015, 0.015, 0.017), soot.mul(0.72)).mul(an.w.mul(0.55).add(0.45));
  m.metalnessNode = mix(surf.x.mul(0.62), float(0.78), bare).mul(float(1).sub(rusty.mul(0.75))).mul(float(1).sub(soot.mul(0.75)));
  m.roughnessNode = mix(surf.y.mul(0.52).add(an.z.mul(0.48)), an.z.mul(0.75), bare).add(bn.z.sub(0.5).mul(0.28)).add(rusty.mul(0.2)).add(soot.mul(0.26)).clamp(0.18, 1);
  const lean = an.xy.mul(2).sub(1).mul(0.9).add(bn.xy.mul(2).sub(1).mul(0.4)).toVar();
  m.normalNode = normalMap(vec3(lean.mul(0.5).add(0.5), 1));
  // Subtle silver-slate Fresnel silhouette rim so dark hulls stay legible against atmospheric mist.
  const rim = float(1).sub(normalView.dot(positionViewDirection).abs()).pow(3.8).mul(0.16);
  const rimCol = vec3(0.24, 0.27, 0.32).mul(rim);
  m.emissiveNode = tint.mul(surf.z).mul(lamp).add(wear(noise, 0.18 / size)).add(rimCol);
  return m;
}

/** A gun: the same hardware, but its barrels run red when it's worked hard, and a railgun's bars light up as they fill. Barrels point along -z. */
export function gunMaterial(noise: Noise, scans: Scans, size: number): THREE.MeshStandardNodeMaterial {
  const m = partMaterial(noise, scans, size), z = positionGeometry.z.negate(), heat = perObject('barrel'), full = perObject('charge'), n = tri(noise, positionGeometry.mul(0.31)).x.mul(0.6).add(0.62);
  const t = heat.mul(smoothstep(0.35, 1.9, z)).mul(smoothstep(8.5, 1.6, z).mul(0.35).add(0.65)).mul(n).clamp(0, 1);
  const burn = vec3(t.pow(2.2).mul(5.5), t.pow(3.7).mul(3.1), t.pow(5.6).mul(1.7)).mul(0.55);
  const run = z.mul(2.6).sub(time.mul(26)).sin().mul(0.5).add(0.5).pow(3).mul(0.7).add(0.5), bars = smoothstep(0.5, 0.1, positionGeometry.y.abs()).mul(smoothstep(0.4, 0.1, positionGeometry.x.abs())).mul(smoothstep(0.2, 0.6, z));
  m.emissiveNode = (m.emissiveNode as V3).add(burn).add(vec3(0.75, 0.95, 1.7).mul(full.pow(2)).mul(run).mul(bars).mul(3.2));
  return m;
}

/** Rock that keeps its detail at any size: the same grain on a pebble and on a slab two kilometres long. Six real kinds. */
export function rockMaterial(noise: Noise, facets: Noise, scans: Scans): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const size = attribute<'float'>('size', 'float'), seed = attribute<'float'>('seed', 'float'), spin = attribute<'vec4'>('spin', 'vec4');
  const p = positionGeometry.mul(size).add(seed.mul(371)), n = normalGeometry, layer = seed.fract().mul(97).fract().mul(5.99).floor().toVarying().round() as unknown as F;
  const close = wrap(scans, layer, p.div(13), n), mid2 = wrap(scans, layer, p.div(67).add(0.31), n), far = wrap(scans, layer, p.div(size.mul(0.62).max(150)).add(0.57), n);
  const big = tri(noise, p.div(520)), mid = tri(noise, p.div(74)), beds = tri(noise, p.mul(vec3(0.15, 1, 0.15)).div(140));
  // Broken faces inside the broken faces: each cell of the block is flat and leans its own way, with a crack where two meet.
  const deep = positionView.z.negate(), tall = p.mul(vec3(1, 0.62, 1)), see = (cell: F) => smoothstep(0.0035, 0.012, cell.div(deep)) as unknown as F;
  const s1 = size.mul(0.3).clamp(1.2, 90), s2 = size.mul(0.085).clamp(0.5, 21);
  const c1 = tri(facets, tall.div(s1.mul(5))).toVar(), c2 = tri(facets, tall.div(s2.mul(5)).add(0.37)).toVar(), c3 = tri(facets, tall.div(24).add(0.71)).toVar();
  const k1 = see(s1), k2 = see(s2), k3 = see(float(4.8));
  const lean = close.bend.mul(0.34).add(mid2.bend.mul(0.34)).add(far.bend.mul(0.32)).add(c1.xyz.sub(0.5).mul(k1).mul(0.62)).add(c2.xyz.sub(0.5).mul(k2).mul(smoothstep(0.3, 0.7, big.y)).mul(0.6)).add(c3.xyz.sub(0.5).mul(k3).mul(0.42));
  const crack = float(1).sub(smoothstep(0.012, 0.075, c1.w)).mul(k1).mul(smoothstep(0.35, 0.6, c1.y)).mul(0.75).max(float(1).sub(smoothstep(0.015, 0.09, c2.w)).mul(k2).mul(smoothstep(0.4, 0.7, c2.x)).mul(0.55)).toVar();
  m.normalNode = transformNormalToView(turn(spin, normalize(n.add(lean)) as unknown as V3));
  // Fractures: hair-thin, running for hundreds of metres, with finer ones between them.
  const f1 = tri(noise, p.mul(vec3(1, 0.55, 1)).div(610)), f2 = tri(noise, p.div(176).add(0.4)), split = smoothstep(0.955, 0.995, f1.z).mul(0.8).max(smoothstep(0.95, 0.995, f2.z).mul(0.55)).toVar();
  // Pale dust gathers in hollows, dark varnish on what sticks out.
  const dust = smoothstep(0.42, 0.2, far.height.mul(0.4).add(mid2.height.mul(0.35)).add(close.height.mul(0.2))).mul(smoothstep(0.35, 0.7, mid.x)).toVar();
  const tone = big.x.mul(0.8).add(beds.y.mul(0.7)).add(0.28), hue = mix(vec3(0.94, 0.98, 1.04), vec3(1.08, 0.98, 0.9), smoothstep(0.35, 0.75, big.y));
  const skin = close.rgb.mul(mid2.rgb.div(0.13).mul(0.5).add(0.5)).mul(far.rgb.div(0.13).mul(0.6).add(0.4)).mul(tone.mul(0.5)).mul(hue);
  // Ice: the same shapes and grain, but pale, glassy where it's clean, blue where you see into it, and dirty in the folds.
  const ice = smoothstep(1.4, 1.6, seed), into = float(1).sub(normalView.dot(positionViewDirection).abs()).toVar(), grime = smoothstep(0.4, 0.75, mid.y.mul(0.5).add(far.height.mul(0.5)));
  const frozen = mix(mix(vec3(0.46, 0.56, 0.62), vec3(0.16, 0.33, 0.44), into.pow(1.4).mul(0.8).add(beds.x.mul(0.25))), skin.mul(1.2), grime.mul(0.6)).mul(close.rgb.x.mul(1.4).add(0.75));
  m.colorNode = mix(mix(skin, vec3(0.1, 0.095, 0.09).mul(tone), dust.mul(0.45)), frozen, ice).mul(close.ao.mul(0.4).add(0.6)).mul(mid2.ao.mul(0.5).add(0.5)).mul(far.ao.mul(0.5).add(0.5)).mul(float(1).sub(split.max(crack))).mul(c1.z.mul(0.24).add(c2.z.mul(0.2)).add(0.78));
  m.roughnessNode = mix(close.rough.mul(0.45).add(0.52).add(dust.mul(0.1)).clamp(0.4, 1), close.rough.mul(0.4).add(grime.mul(0.4)).add(0.12).clamp(0.16, 1), ice);
  return m;
}
