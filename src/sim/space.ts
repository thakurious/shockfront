import { Matrix4, Quaternion, Vector3 } from 'three';
import { Rng } from './rng';
import { CLIFF_SHAPES, ROCK_SHAPES, shapeOf } from './rockShape';

/** 1 u is 3 m. */
export const KM = 1000 / 3;
/** Where the star was. Every run begins this far from it. */
export const STAR = new Vector3(0.16, 0.2, 1).normalize().multiplyScalar(870 * KM);

export type SiteKind = 'wreck' | 'belt' | 'graveyard' | 'canyon' | 'station';
export type HullClass = 'warship' | 'freighter' | 'tanker' | 'carrier' | 'liner' | 'hauler' | 'station';
export const SHIP_CLASSES: HullClass[] = ['freighter', 'warship', 'tanker', 'hauler', 'liner', 'carrier'];
export type RegionKind = 'slate' | 'dust' | 'ice' | 'yard' | 'canyon' | 'rings';
/** A stretch of space hundreds of kilometres across with a character of its own. */
export interface Region { id: string; kind: RegionKind; name: string; pos: Vector3 }
interface Character { names: string[]; about: string; /** Chance that a cell holds a place, and what sort. */ full: number; kinds: [SiteKind, number][]; /** How often you're found, against normal. */ quiet: number }
export const REGIONS: Record<RegionKind, Character> = {
  slate: { names: ['Slate Reach', 'The Long Grey', 'Hollow Water', 'Quiet Mile'], about: 'Cold gas and scattered wrecks', full: 0.62, kinds: [['belt', 0.37], ['wreck', 0.29], ['graveyard', 0.22], ['station', 0.12]], quiet: 1 },
  dust: { names: ['Amber Banks', 'Ochre Shelf', 'The Tallows', 'Burnt Orchard'], about: 'Thick dust. Hunters lose you easily in here', full: 0.5, kinds: [['belt', 0.42], ['wreck', 0.38], ['graveyard', 0.1], ['station', 0.1]], quiet: 1.7 },
  ice: { names: ['Pale Shoal', 'Rime Fields', 'The White Tithe', 'Frostwake'], about: 'What is left of an ocean moon', full: 0.75, kinds: [['belt', 0.7], ['wreck', 0.13], ['graveyard', 0.08], ['station', 0.09]], quiet: 1 },
  yard: { names: ['The Breakers', 'Fleet Rest', 'Iron Roost', 'Last Convoy'], about: 'A whole fleet died here. Guns everywhere, and people after them', full: 0.88, kinds: [['belt', 0.08], ['wreck', 0.36], ['graveyard', 0.44], ['station', 0.12]], quiet: 0.7 },
  canyon: { names: ['The Clefts', 'Splinter Deep', 'Anvil Gate', 'The Narrows'], about: 'A world split along its seams', full: 0.72, kinds: [['belt', 0.3], ['wreck', 0.12], ['graveyard', 0.04], ['canyon', 0.54]], quiet: 1 },
  rings: { names: ['Crownfall', 'The Halo Roads', 'Broken Diadem', 'Orison'], about: 'Great worlds, and the rings they tore from their moons', full: 0.55, kinds: [['belt', 0.56], ['wreck', 0.15], ['graveyard', 0.13], ['station', 0.16]], quiet: 1 },
};
export interface Rock { pos: Vector3; radius: number; variant: number; quat: Quaternion }
/** One piece of a dead ship: a long hull section lying along its own Z. `ship` is the number the whole ship was built from, `from` and `to` how much of it this is. */
export interface Hulk { pos: Vector3; quat: Quaternion; length: number; /** Half its width, as a share of its length. */ girth: number; cls: HullClass; ship: number; from: number; to: number }
/** Something torn off: a sheet of plate, a girder, a crate. */
export interface Scrap { pos: Vector3; quat: Quaternion; size: number }
export interface Site {
  id: string;
  kind: SiteKind;
  name: string;
  /** Everything about a place is in absolute coordinates; the world around the player is moved, never this. */
  pos: Vector3;
  radius: number;
  rocks: Rock[];
  hulks: Hulk[];
  scrap: Scrap[];
  guns: Vector3[];
  region: RegionKind;
  /** Mines still clinging to the rock: which one, and which way out of it they stand. */
  rigs: { rock: number; dir: Vector3 }[];
  /** The way through, end to end, if there is one. */
  path: Vector3[];
  /** Guards still waiting there, as a threat budget. */
  guard: number;
  visited: boolean;
  gone: boolean;
}
export interface Planet { pos: Vector3; radius: number; kind: 'giant' | 'moon'; seed: number; ring: boolean; gone: boolean }

const CELL = 150 * KM;
/** How the dice are loaded: worlds should be an event, not wallpaper. */
const COMMON: RegionKind[] = ['slate', 'slate', 'dust', 'dust', 'dust', 'ice', 'ice', 'yard', 'yard', 'canyon', 'canyon', 'rings'];
const PLANET_CELL = 2600 * KM;
const REGION_CELL = 900 * KM;
const SHIPS = ['Ardent Toll', 'Meridian Haul', 'Lasting Grace', 'Copper Saint', 'Long Patience', 'Harrow Queen', 'Quiet Margin', 'Bright Ledger', 'Tamsin Reach', 'Ninth Bell', 'Oslo Drift', 'Far Tithe'];
const FIELDS = ['Kessler Shelf', 'The Teeth', 'Marrow Field', 'Slate Narrows', 'Broken Tithe', 'Ossuary', 'The Shoals', 'Anvil Drift', 'Grey Orchard', 'Cinder Reef'];
const CLEFTS = ['The Long Cleft', 'Threadneedle', 'Hangman\'s Reach', 'Split Tooth', 'Miner\'s Folly', 'The Gullet', 'Echo Run'];
const PORTS = ['Port Sorrow', 'Halfway House', 'Lantern Station', 'Tully Roads', 'The Wheelhouse', 'Coldharbour', 'Saint Elmo', 'Far Light'];
const YARDS = ['Breakers Row', 'The Quiet Fleet', 'Convoy Nine', 'Last Muster', 'Tow Point', 'Hollow Dock'];

const hash = (seed: number, x: number, y: number, z: number) => {
  let h = seed ^ Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> 0;
};
const dir = (r: Rng, out = new Vector3()) => {
  const z = r.range(-1, 1), a = r.range(0, Math.PI * 2), k = Math.sqrt(1 - z * z);
  return out.set(k * Math.cos(a), z, k * Math.sin(a));
};
const spin = (r: Rng) => new Quaternion().setFromAxisAngle(dir(r), r.range(0, Math.PI * 2));

/**
 * An endless space decided by one number. Nothing is stored: a cell is worked out from the seed when somebody
 * comes near it, and comes out the same every time, from every direction.
 */
export class Space {
  private readonly cells = new Map<string, Site | null>();
  private readonly planetCells = new Map<string, Planet[]>();

  private readonly regionCells = new Map<string, Region>();

  constructor(readonly seed: number) {}

  private regionCell(x: number, y: number, z: number): Region {
    const id = `${x},${y},${z}`;
    let g = this.regionCells.get(id);
    if (g) return g;
    const r = new Rng(hash(this.seed ^ 0x7a3c19, x, y, z)), home = !x && !y && !z, kinds = COMMON;
    // You always start in slate, with the tall dust ahead: the first new place is never far off.
    const kind = home ? 'slate' : x === 0 && y === 0 && z === -1 ? 'dust' : kinds[r.int(kinds.length)], { names } = REGIONS[kind], j = () => (home ? 0 : r.range(-0.24, 0.24));
    g = { id, kind, name: names[r.int(names.length)], pos: new Vector3((x + j()) * REGION_CELL, (y + j()) * REGION_CELL, (z + j()) * REGION_CELL) };
    this.regionCells.set(id, g);
    return g;
  }

  /** The nearest few, closest first. You're in the first. */
  regionsNear(at: Vector3, n = 8): Region[] {
    const c = [at.x, at.y, at.z].map((v) => Math.round(v / REGION_CELL)), out: { g: Region; d: number }[] = [];
    for (let x = c[0] - 1; x <= c[0] + 1; x++) for (let y = c[1] - 1; y <= c[1] + 1; y++) for (let z = c[2] - 1; z <= c[2] + 1; z++) { const g = this.regionCell(x, y, z); out.push({ g, d: g.pos.distanceToSquared(at) }); }
    return out.sort((a, b) => a.d - b.d).slice(0, n).map((o) => o.g);
  }

  sitesNear(at: Vector3, range: number): Site[] {
    const out: Site[] = [], n = Math.ceil(range / CELL), cx = Math.floor(at.x / CELL), cy = Math.floor(at.y / CELL), cz = Math.floor(at.z / CELL);
    for (let x = cx - n; x <= cx + n; x++) for (let y = cy - n; y <= cy + n; y++) for (let z = cz - n; z <= cz + n; z++) {
      const s = this.cell(x, y, z);
      if (s && s.pos.distanceTo(at) < range + s.radius) out.push(s);
    }
    return out;
  }

  private cell(x: number, y: number, z: number): Site | null {
    const key = `${x},${y},${z}`;
    let s = this.cells.get(key);
    if (s === undefined) this.cells.set(key, (s = this.build(key, x, y, z)));
    return s;
  }

  private build(id: string, x: number, y: number, z: number): Site | null {
    const r = new Rng(hash(this.seed, x, y, z));
    // The first two places are always dead ahead of where you start, so a run never opens on nothing.
    const first = x === 0 && y === 0 && z === -1, second = x === 0 && y === 0 && z === -2;
    const here = new Vector3((x + 0.5) * CELL, (y + 0.5) * CELL, (z + 0.5) * CELL), region = this.regionsNear(here, 1)[0].kind, like = REGIONS[region];
    if (!first && !second && r.next() > like.full) return null;
    const pos = new Vector3((x + r.range(0.2, 0.8)) * CELL, (y + r.range(0.2, 0.8)) * CELL, (z + r.range(0.2, 0.8)) * CELL);
    if (first) pos.set(9, 2.5, -26).multiplyScalar(KM);
    let roll = r.next();
    const kind: SiteKind = first ? 'wreck' : second ? 'belt' : (like.kinds.find(([, k]) => (roll -= k) < 0) ?? like.kinds[0])[0];
    const names = { belt: FIELDS, wreck: SHIPS, graveyard: YARDS, canyon: CLEFTS, station: PORTS }[kind];
    const s: Site = { id, kind, name: names[r.int(names.length)], pos, radius: 0, rocks: [], hulks: [], scrap: [], guns: [], rigs: [], path: [], region, guard: r.range(1.5, 4.5), visited: false, gone: false };
    if (kind === 'belt') this.belt(s, r); else if (kind === 'canyon') this.canyon(s, r); else if (kind === 'wreck') this.wreck(s, r); else if (kind === 'station') this.station(s, r); else this.graveyard(s, r);
    this.scraps(s, r);
    return s;
  }

  private rocks(s: Site, r: Rng, n: number, from: number, to: number, spread: Vector3, q: Quaternion, gap: number) {
    for (let i = 0, tries = 0; i < n && tries < n * 12; tries++) {
      const radius = from + (to - from) * r.next() ** 2.2, p = dir(r).multiplyScalar(r.next() ** 0.45).multiply(spread).applyQuaternion(q);
      if (s.rocks.some((o) => o.pos.distanceTo(p) < (o.radius + radius) * gap)) continue;
      if (s.hulks.some((h) => distToHulk(p, h) < radius * 1.1 + 6)) continue;
      s.rocks.push({ pos: p, radius, variant: r.int(ROCK_SHAPES), quat: spin(r) });
      i++;
    }
  }

  /** A shattered moon: a few slabs kilometres long, and everything that came off them. */
  private belt(s: Site, r: Rng) {
    s.radius = r.range(2600, 3600);
    const q = spin(r), flat = new Vector3(1, 0.42, 1).multiplyScalar(s.radius);
    this.rocks(s, r, 9 + r.int(5), 180, 620, flat.clone().multiplyScalar(0.8), q, 1.12);
    this.rocks(s, r, 70, 18, 110, flat, q, 1.05);
    this.rocks(s, r, 240, 3, 16, flat, q, 1.02);
    this.guns(s, r, 2, s.radius * 0.5);
    s.rigs.push({ rock: s.rocks.reduce((b, o, i) => (o.radius > s.rocks[b].radius ? i : b), 0), dir: new Vector3(0.4, 0.75, 0.5).normalize() });
  }

  /** A crack right through a small world: two walls of cliff facing each other, kilometres long, with room to fly between. */
  private canyon(s: Site, r: Rng) {
    // Turned so the light comes in over one wall and down the other, never square along the floor.
    const from = new Vector3(r.next() < 0.5 ? -0.42 : 0.42, 0.8, r.range(-0.5, 0.5)).normalize(), sun = STAR.clone().sub(s.pos).normalize();
    const q = new Quaternion().setFromAxisAngle(sun, r.range(0, 6.28)).multiply(new Quaternion().setFromUnitVectors(from, sun)), long = r.range(5200, 7600), n = Math.round(long / 340), bend = r.range(260, 620), turns = r.range(1.2, 2.6), phase = r.range(0, 6.28), wide = r.range(120, 175), p = new Vector3();
    s.radius = long * 0.56;
    const line = (t: number) => new Vector3(Math.sin(t * turns * 6.28 + phase) * bend, Math.cos(t * turns * 4.1 + phase * 1.7) * bend * 0.5, (t - 0.5) * long);
    for (let i = 0; i <= 24; i++) s.path.push(line(i / 24).applyQuaternion(q));
    // One column after another, each split from the next, and broken blocks heaped behind and below them.
    const face = new Quaternion(), out = new Vector3(), ahead = new Vector3(), basis = new Matrix4();
    for (let i = 0; i < n; i++) for (const side of [-1, 1]) {
      const t = (i + 0.5 + r.range(-0.12, 0.12)) / n, at = line(t), radius = r.range(330, 760);
      // A tooth missing here and there lets the light through.
      ahead.copy(line(t + 0.01)).sub(at).normalize(); out.set(side, 0, 0).addScaledVector(ahead, -side * ahead.x).normalize();
      face.setFromRotationMatrix(basis.makeBasis(out, ahead.clone().cross(out), ahead)).multiply(new Quaternion().setFromAxisAngle(dir(r), r.range(0, 0.2)));
      if (r.next() < 0.13) continue;
      p.copy(at).addScaledVector(out, wide + radius * 0.47 + (r.next() < 0.3 ? r.range(40, 220) : 0)).add(new Vector3(0, r.range(-0.62, 0.05) * radius, 0)).applyQuaternion(q);
      s.rocks.push({ pos: p.clone(), radius, variant: ROCK_SHAPES + r.int(CLIFF_SHAPES), quat: face.clone().premultiply(q) });
      if (i % 4 === 2 && r.next() < 0.9) s.rigs.push({ rock: s.rocks.length - 1, dir: new Vector3(-side, r.range(-0.25, 0.35), r.range(-0.2, 0.2)).normalize().applyQuaternion(q) });
      const lump = r.range(120, 300);
      p.copy(at).addScaledVector(out, wide + lump * 1.05 + r.range(0, 260)).add(new Vector3(0, (r.next() < 0.6 ? -1 : 1) * r.range(420, 760), 0)).applyQuaternion(q);
      s.rocks.push({ pos: p.clone(), radius: lump, variant: r.int(ROCK_SHAPES), quat: spin(r) });
    }
    // The body of the world the crack runs through: great slabs shoulder to shoulder behind each wall.
    for (let i = 0, m = Math.round(long / 850); i <= m; i++) for (const side of [-1, 1]) {
      const at = line(i / m), radius = r.range(900, 1500);
      p.copy(at).add(new Vector3(side * (wide + 560 + radius * r.range(0.42, 0.6)), r.range(-0.4, 0.1) * radius, r.range(-120, 120))).applyQuaternion(q);
      if (s.path.some((o) => o.distanceTo(p) < radius * 0.62 + wide)) continue;
      s.rocks.push({ pos: p.clone(), radius, variant: ROCK_SHAPES + r.int(CLIFF_SHAPES), quat: q.clone().multiply(new Quaternion().setFromAxisAngle(dir(r), r.range(0, 0.35))) });
    }
    // Loose rock in the channel: enough to weave round, never enough to block it.
    for (let i = 0; i < 230; i++) {
      p.copy(dir(r)).multiplyScalar(wide * r.range(0.2, 1.1)).add(line(r.next())).applyQuaternion(q);
      const radius = 2.5 + 16 * r.next() ** 3;
      if (s.rocks.some((o) => o.pos.distanceTo(p) < o.radius * 0.9 + radius)) continue;
      s.rocks.push({ pos: p.clone(), radius, variant: r.int(ROCK_SHAPES), quat: spin(r) });
    }
    for (let i = 0; i < 4; i++) s.guns.push(line(0.15 + i * 0.23).add(dir(r).multiplyScalar(wide * 0.4)).applyQuaternion(q));
  }

  /** One great ship, broken into sections that have drifted apart along its length. */
  private wreck(s: Site, r: Rng) {
    const q = spin(r), n = 2 + r.int(2), length = r.range(900, 1300), ship = r.int(1e6), cls = SHIP_CLASSES[r.int(SHIP_CLASSES.length)], girth = girthOf(cls, r) * 1.25, along = new Vector3(0, 0, 1).applyQuaternion(q);
    s.radius = length * n * 0.62;
    for (let i = 0; i < n; i++) {
      const bend = new Quaternion().setFromAxisAngle(dir(r), r.range(0.02, 0.3));
      s.hulks.push({ pos: along.clone().multiplyScalar((i - (n - 1) / 2) * length * 1.16).add(dir(r).multiplyScalar(length * 0.09)), quat: bend.multiply(q), length: length * r.range(0.92, 1), girth, cls, ship, from: i / n, to: (i + 1) / n });
    }
    this.rocks(s, r, 26, 5, 34, new Vector3(1, 0.7, 1).multiplyScalar(s.radius), q, 1.3);
    this.guns(s, r, 3, length * 0.4);
  }

  private graveyard(s: Site, r: Rng) {
    s.radius = r.range(1900, 2600);
    for (let i = 0, n = (s.region === 'yard' ? 11 : 6) + r.int(4); i < n; i++) {
      const length = r.range(190, 700), cls = SHIP_CLASSES[r.int(SHIP_CLASSES.length)], half = r.next(), cut = r.range(0.4, 0.62), pos = dir(r).multiplyScalar(s.radius * r.range(0.15, 0.95));
      if (s.hulks.some((h) => h.pos.distanceTo(pos) < (h.length + length) * 0.55)) continue;
      s.hulks.push({ pos, quat: spin(r), length, girth: girthOf(cls, r) * (half < 0.35 ? 1.5 : 1), cls, ship: r.int(1e6), from: half < 0.18 ? cut : 0, to: half >= 0.18 && half < 0.35 ? cut : 1 });
    }
    this.rocks(s, r, 30, 4, 26, new Vector3(1, 1, 1).multiplyScalar(s.radius), spin(r), 1.3);
    this.guns(s, r, 4, s.radius * 0.5);
  }

  /** A port: one great wheel, long empty, with whoever was docked when the light went out. */
  private station(s: Site, r: Rng) {
    const length = r.range(900, 1500), q = spin(r);
    s.radius = length * 1.15;
    s.hulks.push({ pos: new Vector3(), quat: q, length, girth: 0.47, cls: 'station', ship: r.int(1e6), from: 0, to: 1 });
    for (let i = 0; i < 4; i++) {
      const cls = SHIP_CLASSES[r.int(SHIP_CLASSES.length)], long = r.range(160, 420), pos = dir(r).multiplyScalar(length * r.range(0.68, 0.95));
      if (s.hulks.some((h, j) => j && h.pos.distanceTo(pos) < (h.length + long) * 0.55)) continue;
      s.hulks.push({ pos, quat: spin(r), length: long, girth: girthOf(cls, r), cls, ship: r.int(1e6), from: 0, to: 1 });
    }
    this.rocks(s, r, 24, 4, 30, new Vector3(1, 1, 1).multiplyScalar(s.radius), q, 1.3);
    this.guns(s, r, 3, length * 0.4);
  }

  /** What came off the hulls, thickest close to them. */
  private scraps(s: Site, r: Rng) {
    const n = { wreck: 90, graveyard: 110, station: 60, canyon: 0, belt: 0 }[s.kind], out = new Vector3();
    for (let i = 0; i < n; i++) {
      const h = s.hulks[r.int(s.hulks.length)], size = 2 + 15 * r.next() ** 2.4;
      dir(r, out).multiplyScalar(h.length * h.girth * r.range(1.1, 1.3) + 8 + 260 * r.next() ** 2).add(new Vector3(0, 0, r.range(-0.6, 0.6) * h.length).applyQuaternion(h.quat)).add(h.pos);
      if (s.hulks.some((o) => distToHulk(out, o) < size + 3)) continue;
      s.scrap.push({ pos: out.clone(), quat: spin(r), size });
    }
  }

  private guns(s: Site, r: Rng, n: number, spread: number) {
    for (let i = 0; i < n; i++) s.guns.push(dir(r).multiplyScalar(spread * r.range(0.4, 1)));
  }

  /** Worlds. Rare and enormous: always something for the eye to measure everything else against. */
  planetsNear(at: Vector3): Planet[] {
    const out: Planet[] = [], c = [at.x, at.y, at.z].map((v) => Math.floor(v / PLANET_CELL));
    for (let x = c[0] - 1; x <= c[0] + 1; x++) for (let y = c[1] - 1; y <= c[1] + 1; y++) for (let z = c[2] - 1; z <= c[2] + 1; z++) {
      const key = `${x},${y},${z}`;
      let ps = this.planetCells.get(key);
      if (!ps) {
        const r = new Rng(hash(this.seed ^ 0x51ed27, x, y, z));
        ps = [];
        // One system always lies ahead of the start, off to the side, where you see it from the first second.
        const home = x === 0 && y === 0 && z === -1;
        const clearOf = (pos: Vector3, pad: number) => ps!.every((o) => o.pos.distanceTo(pos) > o.radius * (o.ring ? 2.7 : 1.5) + pad);
        const world = (pos: Vector3, radius: number, ring: boolean, moons: number) => {
          // Never spawn overlapping giants or intersecting ring systems!
          if (!home && !clearOf(pos, radius * (ring ? 2.7 : 1.5))) return;
          ps!.push({ pos, radius, kind: 'giant', seed: home ? 0 : 1 + r.int(9999), ring, gone: false });
          for (let i = 0; i < moons; i++) {
            const mr = (home ? 24 : r.range(14, 44)) * KM;
            for (let tries = 0; tries < 8; tries++) {
              // Keep moons cleanly outside any ring disc (ring outer edge is ~2.58*R) and clear of sibling moons.
              const distMult = ring ? r.range(3.2, 4.6) : r.range(2.3, 4.0);
              const mp = home ? new Vector3(210, 62, -520).multiplyScalar(KM) : dir(r).multiplyScalar(radius * distMult).add(pos);
              if (home || clearOf(mp, mr * 2.2)) {
                ps!.push({ pos: mp, radius: mr, kind: 'moon', seed: r.int(1000), ring: false, gone: false });
                break;
              }
            }
          }
        };
        if (home) world(new Vector3(-330, 150, -900).multiplyScalar(KM), 205 * KM, true, 1);
        else {
          // Every ring region has its great world just off the middle. Anywhere else one is a rare thing.
          const size = PLANET_CELL / REGION_CELL, in_ = (v: number, k: number) => Math.floor(v / PLANET_CELL) === k;
          for (let i = Math.floor(x * size); i <= (x + 1) * size; i++) for (let j = Math.floor(y * size); j <= (y + 1) * size; j++) for (let k = Math.floor(z * size); k <= (z + 1) * size; k++) {
            const g = this.regionCell(i, j, k);
            if (g.kind === 'rings' && in_(g.pos.x, x) && in_(g.pos.y, y) && in_(g.pos.z, z)) world(dir(r).multiplyScalar(430 * KM).add(g.pos), r.range(150, 260) * KM, true, 1 + r.int(3));
          }
          if (r.next() < 0.16) world(new Vector3((x + r.range(0.2, 0.8)) * PLANET_CELL, (y + r.range(0.2, 0.8)) * PLANET_CELL, (z + r.range(0.2, 0.8)) * PLANET_CELL), r.range(90, 220) * KM, r.next() < 0.3, r.int(3));
        }
        this.planetCells.set(key, ps);
      }
      // Also guard across adjacent cell boundaries so neighboring giant/moon systems never intersect.
      for (const p of ps) {
        if (p.seed === 0 || out.every((o) => o.pos.distanceTo(p.pos) > o.radius * (o.ring ? 2.65 : 1.35) + p.radius * (p.ring ? 2.65 : 1.35))) out.push(p);
      }
    }
    return out;
  }

  /** A few loose rocks anywhere at all, so even empty space moves past you. */
  strays(at: Vector3, range: number): Rock[] {
    const size = 900, out: Rock[] = [], lo = [at.x, at.y, at.z].map((v) => Math.floor((v - range) / size)), hi = [at.x, at.y, at.z].map((v) => Math.floor((v + range) / size));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
      const r = new Rng(hash(this.seed ^ 0x2f6e2b, x, y, z));
      if (r.next() > 0.3) continue;
      out.push({ pos: new Vector3((x + r.next()) * size, (y + r.next()) * size, (z + r.next()) * size), radius: 3 + 26 * r.next() ** 3, variant: r.int(ROCK_SHAPES), quat: spin(r) });
    }
    return out;
  }
}

/** Where a mine stands on its rock, which way up, and how big. Its Y points out of the stone, its X up the face. */
export function rigAt(s: Site, i: number): { at: Vector3; quat: Quaternion; size: number } {
  const { rock, dir: out } = s.rigs[i], r = s.rocks[rock], d = out.clone();
  if (s.kind === 'canyon') d.applyQuaternion(r.quat.clone().invert());
  return { at: d.clone().multiplyScalar(shapeOf(r.variant)(d) * r.radius * 0.985).applyQuaternion(r.quat).add(r.pos), quat: r.quat.clone().multiply(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d)), size: Math.min(1.7, r.radius / 330) };
}

/** How stout each sort of ship is. */
const girthOf = (cls: HullClass, r: Rng) => ({ warship: 0.085, freighter: 0.09, tanker: 0.1, carrier: 0.135, liner: 0.105, hauler: 0.115, station: 0.47 })[cls] * r.range(0.85, 1.2);

const ax = new Vector3(), rel = new Vector3(), un = new Quaternion();
/** A hull as a handful of balls in its own frame, for bumping into, hiding behind and swinging round. Drawn hulls keep inside the same shape. */
export function ballsOf(h: Pick<Hulk, 'length' | 'girth' | 'cls'>): { at: Vector3; r: number }[] {
  const L = h.length, out: { at: Vector3; r: number }[] = [];
  if (h.cls === 'station') {
    for (let i = 0; i < 30; i++) { const a = (i / 30) * Math.PI * 2; out.push({ at: new Vector3(Math.cos(a) * 0.39 * L, Math.sin(a) * 0.39 * L, 0), r: 0.052 * L }); }
    for (let i = 0; i < 11; i++) out.push({ at: new Vector3(0, 0, (i / 10 - 0.5) * 0.66 * L), r: 0.07 * L });
    return out;
  }
  const r = h.girth * L * 0.92, n = Math.ceil(L / (r * 0.95));
  for (let i = 0; i < n; i++) out.push({ at: new Vector3(0, 0, ((i + 0.5) / n - 0.5) * (L - r)), r });
  return out;
}
/** From a point to the skin of a hull, both relative to the same place. Negative inside. */
export function distToHulk(p: Vector3, h: Hulk): number {
  if (h.cls === 'station') {
    rel.subVectors(p, h.pos).applyQuaternion(un.copy(h.quat).invert());
    const flat = Math.hypot(rel.x, rel.y);
    return Math.min(Math.hypot(flat - 0.39 * h.length, rel.z) - 0.055 * h.length, Math.hypot(flat, Math.max(0, Math.abs(rel.z) - 0.4 * h.length)) - 0.075 * h.length);
  }
  ax.set(0, 0, 1).applyQuaternion(h.quat);
  rel.subVectors(p, h.pos);
  const t = Math.max(-h.length / 2, Math.min(h.length / 2, rel.dot(ax)));
  return rel.addScaledVector(ax, -t).length() - h.girth * h.length;
}
