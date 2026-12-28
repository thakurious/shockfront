import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { Rng } from './rng';
import { CLIFF_SHAPES, ROCK_SHAPES, shapeOf } from './rockShape';

/** 1 u is 3 m. */
export const KM = 1000 / 3;
/** A thousand kilometres: the unit worlds are measured in. */
export const MM = 1000 * KM;
/** Where the star was. Every run begins this far from it: 1.3 million km. */
export const STAR = new Vector3(0.16, 0.2, 1).normalize().multiplyScalar(1300 * MM);
/** Rings are a slab this thick (3 km: a thousand times a real ring, and still a 1:50,000 sheet). */
export const RING_THICK = 3 * KM;

export type SiteKind = 'wreck' | 'belt' | 'graveyard' | 'canyon' | 'station';
export type WreckScenario = 'driveShear' | 'convoyAmbush' | 'brokenWheel' | 'tidalCrack' | 'derelictDreadnought';
export type HullClass = 'warship' | 'freighter' | 'tanker' | 'carrier' | 'liner' | 'hauler' | 'station';
export const SHIP_CLASSES: HullClass[] = ['freighter', 'warship', 'tanker', 'hauler', 'liner', 'carrier'];
export type RegionKind = 'slate' | 'dust' | 'ice' | 'yard' | 'canyon' | 'rings' | 'plasma' | 'void';
/** Continuous procedural atmospheric & gameplay parameters rolled per region so even same-type regions look & play uniquely! */
export interface BiomeGenome {
  gas: [number, number, number];
  air: [number, number, number];
  more: number;
  veil: number;
  /** How much the gas here shines by itself, torn apart by radiation: none in most places. */
  ion: number;
  cooling: number;
  shieldRegen: number;
  quiet: number;
  tag: string;
}
/** A stretch of space hundreds of kilometres across with a unique seeded atmosphere & physical gameplay character. */
export interface Region { id: string; kind: RegionKind; name: string; pos: Vector3; genome: BiomeGenome }
interface Character { names: string[]; about: string; /** Chance that a cell holds a place, and what sort. */ full: number; kinds: [SiteKind, number][]; /** How often you're found, against normal. */ quiet: number }
export const REGIONS: Record<RegionKind, Character> = {
  slate: { names: ['Slate Reach', 'The Long Grey', 'Hollow Water', 'Quiet Mile'], about: 'Cold gas and scattered wrecks', full: 0.62, kinds: [['belt', 0.37], ['wreck', 0.29], ['graveyard', 0.22], ['station', 0.12]], quiet: 1 },
  dust: { names: ['Amber Banks', 'Ochre Shelf', 'The Tallows', 'Burnt Orchard'], about: 'Thick silicate dust. Hunters lose you easily in here', full: 0.52, kinds: [['belt', 0.42], ['wreck', 0.38], ['graveyard', 0.1], ['station', 0.1]], quiet: 1.75 },
  ice: { names: ['Pale Shoal', 'Rime Fields', 'The White Tithe', 'Frostwake'], about: 'Cryo-methane drift. Weapons cool nearly twice as fast', full: 0.75, kinds: [['belt', 0.7], ['wreck', 0.13], ['graveyard', 0.08], ['station', 0.09]], quiet: 1 },
  yard: { names: ['The Breakers', 'Fleet Rest', 'Iron Roost', 'Last Convoy'], about: 'A whole fleet died here. Heavy salvage and heavier hunters', full: 0.88, kinds: [['belt', 0.08], ['wreck', 0.36], ['graveyard', 0.44], ['station', 0.12]], quiet: 0.75 },
  canyon: { names: ['The Clefts', 'Splinter Deep', 'Anvil Gate', 'The Narrows'], about: 'Fractured mantle cliffs that damp supernova shockwaves', full: 0.72, kinds: [['belt', 0.3], ['wreck', 0.12], ['graveyard', 0.04], ['canyon', 0.54]], quiet: 1 },
  rings: { names: ['Crownfall', 'The Halo Roads', 'Broken Diadem', 'Orison'], about: 'Crystalline ring-plane shoals and orbital mining rigs', full: 0.56, kinds: [['belt', 0.56], ['wreck', 0.15], ['graveyard', 0.13], ['station', 0.16]], quiet: 1 },
  plasma: { names: ['Ion Veil', 'Vesper Current', 'Cobalt Drift', 'Corona Shoal'], about: 'Ionized plasma nursery. Shields recharge 35% faster here', full: 0.60, kinds: [['wreck', 0.34], ['station', 0.24], ['belt', 0.24], ['graveyard', 0.18]], quiet: 1.15 },
  void: { names: ['Black Meridian', 'Cold Vacuum', 'Far Silence', 'Glass Reach'], about: 'Crystal-clear void. Long sightlines and zero cover', full: 0.44, kinds: [['station', 0.32], ['wreck', 0.30], ['graveyard', 0.22], ['belt', 0.16]], quiet: 0.85 },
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
  /** Forensic disaster blueprint rolled for wreck/graveyard/station/belt sites. */
  scenario?: WreckScenario;
  visited: boolean;
  gone: boolean;
}
/** Monumental outer-rim interstellar exit gate at the Heliopause boundary. */
export interface EscapeGate { pos: Vector3; radius: number; name: string }
export const ORBITAL_ZONES = [
  { zone: 1, maxKm: 3.2e6, name: 'Inner Scorched Belt' },
  { zone: 2, maxKm: 11.5e6, name: 'Temperate Colony Belt' },
  { zone: 3, maxKm: 25e6, name: 'Outer Gas Giant Belt' },
  { zone: 4, maxKm: Infinity, name: 'Heliopause Frontier' },
] as const;
export function zoneOf(distFromStar: number) {
  const km = distFromStar / KM;
  return ORBITAL_ZONES.find((z) => km < z.maxKm) ?? ORBITAL_ZONES[3];
}
export type StarClass = 'supergiant' | 'wolfRayet' | 'hypergiant';
export interface StarGenome {
  cls: StarClass;
  name: string;
  /** Spectral tint along the ragged grazing shock membrane (linear HDR). */
  rimTint: [number, number, number];
  /** Deep furnace / backlit volcanic crevice tint (linear HDR). */
  coreTint: [number, number, number];
  /** Relative density of dark volcanic ash cathedrals (0.85..1.2). */
  ashScale: number;
  /** Radial distance from STAR to the outer Heliopause escape horizon (in world units). */
  escapeDist: number;
  /** Where in the noise this star's fire is cut from: no two break up alike. */
  grain: [number, number, number];
  /** How many fingers of ejecta stand across its face, as a frequency, and how far they reach out past the shock as a share of its radius. */
  fingers: number; fingerReach: number;
  /** Jets out of its poles, if the collapse threw any: which way, how far past the shock (in radii), how wide (tangent of the half-angle), how bright, and whether both poles fire. */
  jet: { axis: [number, number, number]; reach: number; width: number; power: number; twin: boolean; knots: number } | null;
}
export type PlanetArchetype = 'molten' | 'barren' | 'terrestrial' | 'gasGiant' | 'iceGiant' | 'moon';
type RGB = [number, number, number];
/** Everything about how one world looks, rolled from its seed: no two are alike. Colours are linear. */
export interface WorldLook {
  /** Deep, pale and accent colours of the ground or the cloud tops. */
  palette: [RGB, RGB, RGB];
  /** What the air scatters (Rayleigh), per colour, and how much of it there is: 0 for a bare rock. */
  air: RGB; airDepth: number;
  /** Haze (Mie): colour and amount. */
  haze: RGB; hazeDepth: number;
  /** Scale height of the air as a share of the radius. */
  scaleHeight: number;
  /** Cloud bands pole to pole, how far they're sheared, and how many storms. */
  bands: number; shear: number; storms: number;
  /** Share of sky under cloud, sea level, and how far the ice caps reach (0..1 of the way to the equator). */
  cloud: number; sea: number; caps: number;
  /** How much of the ground glows by itself: lava. */
  lava: number;
  /** Turning, radians a second (sped up from life, so you can see it). */
  spin: number;
  /** Where the three patterns sit in the noise. */
  at: RGB;
  /** Rings: colour, how much light they stop, and where the gaps and ripples fall across them. */
  ringTint: RGB; ringDepth: number; ringGaps: [number, number, number][]; ringWaves: [number, number, number][];
}
/** A moon's path round its world. */
export interface Orbit { parent: Planet; a: number; phase: number; lift: number; rate: number; /** Two directions in the parent's equator. */ ex: Vector3; ez: Vector3 }
export interface Planet {
  name: string;
  pos: Vector3;
  radius: number;
  look: WorldLook;
  /** Inner and outer edge of the rings, in radii. */
  ringIn: number; ringOut: number;
  orbit?: Orbit;
  /** Which way its north pole points: rings and moons lie square to this. */
  axis: Vector3;
  kind: 'giant' | 'moon';
  archetype: PlanetArchetype;
  seed: number;
  ring: boolean;
  /** Axial tilt Euler [x, y, z] in radians — rings AND coplanar equatorial moons obey this exact plane! */
  tilt: [number, number, number];
  /** Orbital zone index: 1 inner scorched, 2 temperate, 3 outer gas giants, 4 ice frontier, 5 outer rim. */
  zone: number;
  /** Parent planet seed if this body is a moon. */
  parentSeed?: number;
  gone: boolean;
}

/** An active comet nucleus streaming a star-aligned ion tail and curved dust tail. */
export type PocketKind = 'start' | 'orbit' | 'ring' | 'route' | 'trojan' | 'gate' | 'drift';
/** Somewhere things were left: a few thousand km of wrecks and rock. Everything you can fly to is in one; between them is nothing. */
export interface Pocket { id: string; kind: PocketKind; name: string; pos: Vector3; radius: number; world?: Planet; /** Flat ones lie in a ring: this is square to it. */ up?: Vector3 }

export interface Comet { pos: Vector3; velDir: Vector3; radius: number; tailLen: number; seed: number; gone: boolean }
/** A rotating collapsed pulsar / magnetar relay beacon sweeping twin ionizing radiation cones. */
export interface Beacon { pos: Vector3; axis: Vector3; phase: number; rate: number; reach: number; seed: number; gone: boolean }

const CELL = 150 * KM;
/** Rings aren't rolled: you're in them where a world has them. */
const COMMON: RegionKind[] = ['slate', 'dust', 'dust', 'ice', 'ice', 'yard', 'canyon', 'plasma', 'plasma', 'void'];
const OPEN_KINDS: RegionKind[] = ['slate', 'dust', 'ice', 'plasma', 'void', 'yard'];
const BASE_GENOME: Record<RegionKind, { gas: [number, number, number]; air: [number, number, number]; more: number; veil: number; ion?: number; cooling: number; shieldRegen: number; tag: string }> = {
  slate:  { gas: [0.96, 1.00, 1.06], air: [0.96, 1.00, 1.06], more: 0.00, veil: 1.05, cooling: 1.0,  shieldRegen: 1.0,  tag: '' },
  dust:   { gas: [1.95, 1.32, 0.78], air: [1.45, 1.04, 0.70], more: 0.17, veil: 2.05, cooling: 0.92, shieldRegen: 1.0,  tag: 'DUST STEALTH' },
  ice:    { gas: [0.80, 1.04, 1.18], air: [0.86, 1.06, 1.18], more: 0.04, veil: 1.25, cooling: 1.85, shieldRegen: 1.0,  tag: 'CRYO COOL 1.8x' },
  yard:   { gas: [1.06, 0.98, 0.90], air: [1.08, 1.02, 0.94], more: 0.04, veil: 1.38, cooling: 1.0,  shieldRegen: 1.0,  tag: 'HIGH SALVAGE' },
  canyon: { gas: [1.18, 1.00, 0.84], air: [1.16, 1.00, 0.86], more: 0.04, veil: 1.55, cooling: 1.0,  shieldRegen: 1.0,  tag: 'BLAST COVER' },
  rings:  { gas: [0.98, 0.97, 1.08], air: [0.95, 0.96, 1.06], more: -0.05, veil: 0.95, cooling: 1.15, shieldRegen: 1.0, tag: 'RING SHOAL' },
  plasma: { gas: [0.70, 0.95, 1.45], air: [0.74, 0.96, 1.36], more: 0.09, veil: 1.50, ion: 1, cooling: 1.0,  shieldRegen: 1.35, tag: 'ION SHIELD +35%' },
  void:   { gas: [0.88, 0.94, 1.04], air: [0.86, 0.92, 1.02], more: -0.10, veil: 0.55, cooling: 1.1, shieldRegen: 1.0,  tag: 'CLEAR VOID' },
};
function rollBiomeGenome(kind: RegionKind, r: Rng): BiomeGenome {
  const b = BASE_GENOME[kind];
  const jitter = (v: number, s: number) => Math.max(0.55, v * r.range(1 - s, 1 + s));
  return {
    gas: [jitter(b.gas[0], 0.16), jitter(b.gas[1], 0.14), jitter(b.gas[2], 0.16)],
    air: [jitter(b.air[0], 0.14), jitter(b.air[1], 0.12), jitter(b.air[2], 0.14)],
    more: b.more + r.range(-0.04, 0.05),
    veil: Math.max(0.4, b.veil * r.range(0.76, 1.28)),
    ion: (b.ion ?? 0) * r.range(0.7, 1.3),
    cooling: b.cooling,
    shieldRegen: b.shieldRegen,
    quiet: REGIONS[kind].quiet * r.range(0.88, 1.12),
    tag: b.tag,
  };
}
const PLANET_CELL = 14000 * MM;
const REGION_CELL = 900 * KM;
/** Beyond this from the star there is no chart: only what the cells throw up. */
const CHARTED = 40000 * MM;
const STAR_NAMES = ['Vela', 'Cygnus', 'Carina', 'Acheron', 'Kestrel', 'Ophiuchus', 'Sable', 'Boreal', 'Thule', 'Cinder'];
const STAR_NUMS = ['Prime', 'Majoris', 'IV', 'VII', 'IX', 'Omega', 'Ultima'];
/** Minimum Hill-sphere spacing between any two major planets so giants NEVER crowd the same vista. */
export const hillClearance = (rA: number, rB: number) => Math.max(12 * (rA + rB), 2000 * MM);
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const ROUTES = ['Evac Mark', 'Tow Line', 'Cold Relay', 'Muster Point', 'Lost Convoy', 'Drop Cache', 'Waystation', 'Tanker Rest'];
const ROGUES = ['Wanderer', 'Orphan', 'Nomad', 'Castaway', 'Stray'];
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
  private readonly rogueCells = new Map<string, { planets: Planet[]; pockets: Pocket[] }>();
  private readonly regionCells = new Map<string, Region>();
  /** The dying central star's physical genome for this run. */
  readonly starGenome: StarGenome;
  /** The charted worlds and their moons, out to the Heliopause some 36 million km from the star. */
  readonly systemWorlds: Planet[];
  /** Everywhere in the chart that anything was left behind. Between them space is empty. */
  readonly pockets: Pocket[] = [];
  /** Seeded active comets with star-aligned dual ion/dust tails across the system. */
  readonly systemComets: Comet[];
  /** Seeded rotating pulsar/magnetar relay beacons along the way out. */
  readonly systemBeacons: Beacon[];
  /** High-value Lagrange L4/L5 Trojan salvage clusters orbiting ±60° along major planets' orbits. */
  readonly trojanSites: Site[];
  /** Outer Heliopause Escape Gate at the edge of the dying star system. */
  readonly escapeGate: EscapeGate;

  constructor(readonly seed: number) {
    this.starGenome = this.buildStarGenome();
    const away = STAR.clone().negate().normalize();
    this.escapeGate = {
      pos: STAR.clone().addScaledVector(away, this.starGenome.escapeDist),
      radius: 175,
      name: `${this.starGenome.name} Heliopause Gate`,
    };
    this.systemWorlds = this.buildSystemChart();
    this.buildRoute();
    this.systemComets = this.buildComets();
    this.systemBeacons = this.buildBeacons();
    this.trojanSites = this.buildTrojans();
  }

  private buildStarGenome(): StarGenome {
    const r = new Rng(hash(this.seed ^ 0x4b1d93, 1, 2, 3));
    const classes: StarClass[] = ['supergiant', 'wolfRayet', 'hypergiant'];
    const cls = classes[r.int(classes.length)];
    const name = `${STAR_NAMES[r.int(STAR_NAMES.length)]} ${STAR_NUMS[r.int(STAR_NUMS.length)]}`;
    const escapeDist = r.range(35500, 39000) * MM;
    const r2 = new Rng(hash(this.seed ^ 0x7e11a5, 4, 5, 6));
    const grain: [number, number, number] = [r2.next(), r2.next(), r2.next()];
    // Stripped stars go off lopsided and throw jets more often; swollen ones mostly just burst.
    const axis = new Vector3(r2.range(-1, 1), r2.range(-1, 1), r2.range(-1, 1)).normalize();
    // Never straight down the road out: a jet is something to see, not to be inside.
    const out = STAR.clone().negate().normalize();
    if (Math.abs(axis.dot(out)) > 0.75) axis.addScaledVector(out, -axis.dot(out) * 0.8).normalize();
    const jets = r2.next() < (cls === 'wolfRayet' ? 0.85 : cls === 'hypergiant' ? 0.55 : 0.4);
    const jet = jets ? { axis: axis.toArray() as [number, number, number], reach: r2.range(0.7, 1.9), width: r2.range(0.035, 0.085), power: r2.range(0.6, 1.3), twin: r2.next() < 0.7, knots: r2.range(3, 9) } : null;
    const shape = { grain, fingers: r2.range(1.2, 2.5), fingerReach: r2.range(0.06, 0.125), jet };
    if (cls === 'wolfRayet') {
      return { cls, name, rimTint: [0.58, 0.84, 1.12], coreTint: [1.45, 0.68, 0.24], ashScale: r.range(0.88, 1.04), escapeDist, ...shape };
    }
    if (cls === 'hypergiant') {
      return { cls, name, rimTint: [0.68, 0.78, 0.94], coreTint: [1.55, 0.56, 0.16], ashScale: r.range(1.06, 1.24), escapeDist, ...shape };
    }
    return { cls, name, rimTint: [0.52, 0.72, 0.96], coreTint: [1.62, 0.64, 0.20], ashScale: r.range(0.95, 1.12), escapeDist, ...shape };
  }

  /** One world, whole: its size, its lean, its look. */
  private world(r: Rng, name: string, pos: Vector3, radius: number, archetype: PlanetArchetype, ring: boolean, zone: number, tilt: [number, number, number]): Planet {
    const ringIn = r.range(1.22, 1.45), ringOut = Math.min(2.5, ringIn + r.range(0.62, 1.1));
    return {
      name, pos, radius, kind: archetype === 'moon' ? 'moon' : 'giant', archetype, seed: 1 + r.int(999999), ring, tilt, zone, gone: false,
      look: rollLook(archetype, r), ringIn, ringOut, axis: new Vector3(0, 1, 0).applyQuaternion(new Quaternion().setFromEuler(new Euler(...tilt))),
    };
  }

  /** Moons in the plane of the rings, each on its own circle, further out each time. */
  private moons(r: Rng, planet: Planet, count: number, most = 99): Planet[] {
    const out: Planet[] = [];
    let mult = planet.ring ? r.range(3.6, 4.6) : r.range(3.0, 4.5);
    for (let i = 0; i < count && mult < most; i++) {
      const radius = Math.max(420 * KM, Math.min(planet.radius * 0.3, r.range(800, 2500) * KM)), a = planet.radius * mult;
      // Sped up from life: the nearest goes round in a couple of hours, and you can watch it move.
      const tq = new Quaternion().setFromEuler(new Euler(...planet.tilt));
      const orbit: Orbit = { parent: planet, a, ex: new Vector3(1, 0, 0).applyQuaternion(tq), ez: new Vector3(0, 0, 1).applyQuaternion(tq), phase: r.range(0, Math.PI * 2), lift: r.range(-0.02, 0.02), rate: (Math.PI * 2 / 7200) * (4 / mult) ** 1.5 * r.range(0.8, 1.25) * (r.next() < 0.12 ? -1 : 1) };
      const moon = this.world(r, `${planet.name} ${'abcdef'[i]}`, new Vector3(), radius, 'moon', false, planet.zone, [r.range(-0.4, 0.4), r.range(-3, 3), r.range(-0.4, 0.4)]);
      moon.orbit = orbit; moon.parentSeed = planet.seed;
      placeMoon(moon, 0);
      out.push(moon);
      mult *= r.range(1.5, 2.1);
    }
    return out;
  }

  /** A point in a world's own frame: so many radii out, so far round, so far above its equator. */
  private about(w: Planet, radii: number, az: number, lat: number): Vector3 {
    const q = new Quaternion().setFromEuler(new Euler(...w.tilt));
    return new Vector3(Math.cos(az) * Math.cos(lat), Math.sin(lat), Math.sin(az) * Math.cos(lat)).multiplyScalar(radii * w.radius).applyQuaternion(q).add(w.pos);
  }

  /** What was left in orbit: low over the world, high above it, and in among the rings. Nowhere a moon will come through. */
  private worldPockets(r: Rng, w: Planet, moons: Planet[], out: Pocket[], low = true) {
    const clear = (pos: Vector3, radius: number) => moons.every((m) => {
      const rel = pos.clone().sub(w.pos), h = rel.dot(w.axis), flat = Math.sqrt(Math.max(0, rel.lengthSq() - h * h)), o = m.orbit!;
      return Math.hypot(flat - o.a, Math.abs(h) - Math.abs(o.a * o.lift)) > radius + m.radius * 1.5 + 300 * KM;
    });
    const sign = () => (r.next() < 0.5 ? -1 : 1);
    if (low) {
      const rr = r.range(1.3, 1.75), radius = Math.min(3000 * KM, Math.max(600 * KM, (rr - 1) * w.radius * 0.5));
      out.push({ id: `${w.seed}-low`, kind: 'orbit', name: `Low over ${w.name}`, pos: this.about(w, rr, r.range(0, 6.283), sign() * r.range(0.35, 1.05)), radius, world: w });
    }
    for (let tries = 0; tries < 12; tries++) {
      const pos = this.about(w, r.range(2.4, 3.4), r.range(0, 6.283), sign() * r.range(0.35, 0.95)), radius = r.range(1800, 3200) * KM;
      if (!clear(pos, radius)) continue;
      out.push({ id: `${w.seed}-high`, kind: 'orbit', name: `High over ${w.name}`, pos, radius, world: w });
      break;
    }
    if (w.ring) for (let i = 0, n = 2 + r.int(2); i < n; i++) {
      out.push({ id: `${w.seed}-ring${i}`, kind: 'ring', name: `${w.name} rings`, pos: this.about(w, r.range(w.ringIn + 0.08, w.ringOut - 0.08), r.range(0, 6.283), 0), radius: r.range(1600, 2600) * KM, world: w, up: w.axis });
    }
  }

  /**
   * The chart, outward from the star. Worlds are their true size; only the distances between them are drawn in.
   * - The run begins in high orbit over a scorched inner world, a different one every time.
   * - Zone 2: two rocky worlds, some with seas and air.
   * - Zone 3: two gas giants, tens of thousands of km across, with rings and moons in the plane of them.
   * - Zone 4: ice giants on the way to the Heliopause.
   */
  private buildSystemChart(): Planet[] {
    const r = new Rng(hash(this.seed ^ 0x51ed27, 7, 13, 29));
    const worlds: Planet[] = [], majors: Planet[] = [], sys = this.starGenome.name.split(' ')[0];
    const away = STAR.clone().negate().normalize();
    const refUp = Math.abs(away.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const uAxis = new Vector3().crossVectors(refUp, away).normalize();
    const vAxis = new Vector3().crossVectors(away, uAxis).normalize();
    const cone = (angle: number, az: number) => away.clone().multiplyScalar(Math.cos(angle)).addScaledVector(uAxis, Math.cos(az) * Math.sin(angle)).addScaledVector(vAxis, Math.sin(az) * Math.sin(angle)).normalize();
    const tiltRoll = (): [number, number, number] => [r.range(0.1, 0.62) * (r.next() < 0.5 ? -1 : 1), r.range(-3.1, 3.1), r.range(-0.5, 0.5)];

    this.pockets.push({ id: 'start', kind: 'start', name: 'Last anchorage', pos: new Vector3(), radius: 3500 * KM });

    // The inner world: three to five radii off, to one side of the way out. Its moons keep clear of where you start.
    {
      const radius = r.range(3000, 6000) * KM, dirV = cone(r.range(0.5, 1.75), r.range(0, Math.PI * 2)), pos = dirV.clone().multiplyScalar(radius * r.range(3.2, 5));
      let tilt: [number, number, number] = [0, 0, 0];
      for (let i = 0; i < 80; i++) {
        tilt = [r.range(-1.5, 1.5), r.range(-3.1, 3.1), r.range(-1.5, 1.5)];
        if (Math.abs(new Vector3(0, 1, 0).applyQuaternion(new Quaternion().setFromEuler(new Euler(...tilt))).dot(dirV)) > 0.62) break;
      }
      const w = this.world(r, `${sys} I`, pos, radius, r.next() < 0.62 ? 'molten' : 'barren', false, 1, tilt);
      const moons = this.moons(r, w, 1 + r.int(2), 9.5);
      majors.push(w); worlds.push(w, ...moons);
      this.worldPockets(r, w, moons, this.pockets);
      // Where you start is its high orbit.
      this.pockets.splice(this.pockets.findIndex((p) => p.id === `${w.seed}-high`), 1);
    }

    const placeOnShell = (radialMm: [number, number], radiusKm: [number, number], archetype: PlanetArchetype, ring: boolean, zone: number, moonCount: number) => {
      for (let tries = 0; tries < 14; tries++) {
        const pos = STAR.clone().addScaledVector(cone(r.range(0.05, 0.2), r.range(0, Math.PI * 2)), r.range(radialMm[0], radialMm[1]) * MM), radius = r.range(radiusKm[0], radiusKm[1]) * KM;
        if (majors.some((o) => o.pos.distanceTo(pos) < hillClearance(o.radius, radius))) continue;
        const w = this.world(r, `${sys} ${ROMAN[majors.length]}`, pos, radius, archetype, ring, zone, tiltRoll());
        const moons = this.moons(r, w, moonCount);
        majors.push(w); worlds.push(w, ...moons);
        this.worldPockets(r, w, moons, this.pockets);
        break;
      }
    };
    const rocky = (): [PlanetArchetype, [number, number]] => (r.next() < 0.6 ? ['terrestrial', [4500, 9000]] : ['barren', [3000, 6500]]);
    let k = rocky(); placeOnShell([4200, 5400], k[1], k[0], false, 2, 1 + r.int(2));
    k = rocky(); placeOnShell([8000, 9600], k[1], k[0], k[0] === 'barren' && r.next() < 0.12, 2, 1 + r.int(2));
    placeOnShell([13000, 15500], [38000, 70000], 'gasGiant', true, 3, 2 + r.int(3));
    placeOnShell([19500, 22500], [36000, 66000], 'gasGiant', r.next() < 0.6, 3, 2 + r.int(3));
    placeOnShell([26500, 28500], [20000, 28000], 'iceGiant', r.next() < 0.5, 4, 1 + r.int(3));
    placeOnShell([31500, 33500], [19000, 27000], 'iceGiant', r.next() < 0.3, 4, 1 + r.int(2));
    return worlds;
  }

  /** The way the last ships went: a string of things dropped and left, from where you start to the gate, by way of every world. */
  private buildRoute() {
    const r = new Rng(hash(this.seed ^ 0x2d93b7, 3, 19, 41)), majors = this.systemWorlds.filter((w) => w.kind === 'giant');
    const stops = [new Vector3(), ...majors.slice(1).map((w) => (this.pockets.find((p) => p.id === `${w.seed}-high`) ?? this.pockets.find((p) => p.world === w))?.pos ?? w.pos), this.escapeGate.pos];
    const side = new Vector3(), along = new Vector3();
    let n = 0;
    for (let i = 1; i < stops.length; i++) {
      const from = stops[i - 1], to = stops[i], len = from.distanceTo(to), legs = Math.max(1, Math.round(len / (r.range(800, 1300) * MM)));
      along.subVectors(to, from).normalize();
      for (let j = 1; j < legs; j++) {
        dir(r, side).addScaledVector(along, -side.dot(along)).normalize();
        const pos = from.clone().lerp(to, (j + r.range(-0.25, 0.25)) / legs).addScaledVector(side, (len / legs) * r.range(0, 0.2));
        if (majors.some((w) => w.pos.distanceTo(pos) < w.radius * 6)) continue;
        this.pockets.push({ id: `route-${n}`, kind: 'route', name: `${ROUTES[r.int(ROUTES.length)]} ${++n}`, pos, radius: r.range(1500, 3200) * KM });
      }
    }
    this.pockets.push({ id: 'gate', kind: 'gate', name: 'Gate roads', pos: this.escapeGate.pos.clone(), radius: 2500 * KM });
  }

  /** Past the chart: a cell of deep space, with now and then a drift of wreckage or a world nobody named. */
  private rogue(x: number, y: number, z: number) {
    const key = `${x},${y},${z}`;
    let c = this.rogueCells.get(key);
    if (c) return c;
    c = { planets: [], pockets: [] };
    this.rogueCells.set(key, c);
    const r = new Rng(hash(this.seed ^ 0x6a9f31, x, y, z)), spot = () => new Vector3((x + r.range(0.2, 0.8)) * PLANET_CELL, (y + r.range(0.2, 0.8)) * PLANET_CELL, (z + r.range(0.2, 0.8)) * PLANET_CELL);
    if (new Vector3((x + 0.5) * PLANET_CELL, (y + 0.5) * PLANET_CELL, (z + 0.5) * PLANET_CELL).distanceTo(STAR) < CHARTED + PLANET_CELL) return c;
    for (let i = 0, n = 1 + r.int(3); i < n; i++) c.pockets.push({ id: `drift-${key}-${i}`, kind: 'drift', name: `${ROUTES[r.int(ROUTES.length)]} ${1 + r.int(89)}`, pos: spot(), radius: r.range(1500, 3500) * KM });
    if (r.next() < 0.35) {
      const roll = r.next(), arch: PlanetArchetype = roll < 0.4 ? 'iceGiant' : roll < 0.65 ? 'gasGiant' : roll < 0.85 ? 'barren' : 'terrestrial';
      const size: [number, number] = arch === 'iceGiant' ? [18000, 28000] : arch === 'gasGiant' ? [34000, 66000] : [2600, 8000];
      const w = this.world(r, `${ROGUES[r.int(ROGUES.length)]}-${100 + r.int(900)}`, spot(), r.range(size[0], size[1]) * KM, arch, (arch === 'iceGiant' || arch === 'gasGiant') && r.next() < 0.5, 5, [r.range(-0.6, 0.6), r.range(-3.1, 3.1), r.range(-0.5, 0.5)]);
      const moons = this.moons(r, w, r.int(3));
      c.planets.push(w, ...moons);
      this.worldPockets(r, w, moons, c.pockets);
    }
    return c;
  }

  /** Move every moon to where it is at this moment of the run. */
  advance(time: number, near?: Planet[]) { for (const w of near ?? this.systemWorlds) if (w.orbit) placeMoon(w, time); }

  /** Seeded active comets streaming dual ion & dust tails across Zones 1–4. */
  private buildComets(): Comet[] {
    const r = new Rng(hash(this.seed ^ 0x3c81e5, 4, 8, 15));
    const away = STAR.clone().negate().normalize();
    const refUp = Math.abs(away.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const uAxis = new Vector3().crossVectors(refUp, away).normalize();
    const vAxis = new Vector3().crossVectors(away, uAxis).normalize();
    const out: Comet[] = [];
    const shells = [2200, 5800, 11000, 17500, 25000, 30000];
    for (let i = 0; i < shells.length; i++) {
      const az = r.range(0, Math.PI * 2), cone = r.range(0.04, 0.2);
      const dirV = away.clone().multiplyScalar(Math.cos(cone)).addScaledVector(uAxis, Math.cos(az) * Math.sin(cone)).addScaledVector(vAxis, Math.sin(az) * Math.sin(cone)).normalize();
      const pos = STAR.clone().addScaledVector(dirV, (shells[i] + r.range(-400, 400)) * MM);
      if (this.systemWorlds.some((w) => w.pos.distanceTo(pos) < w.radius * 8)) continue;
      const tangent = new Vector3().crossVectors(dirV, dir(r)).normalize();
      out.push({ pos, velDir: tangent, radius: r.range(2.2, 4.8) * KM, tailLen: r.range(150, 600) * MM, seed: 1 + r.int(99999), gone: false });
    }
    return out;
  }

  /** Rare rotating collapsed pulsar / magnetar relay beacons sweeping twin radiation cones, left to mark the way out. */
  private buildBeacons(): Beacon[] {
    const r = new Rng(hash(this.seed ^ 0x91d4a7, 5, 11, 23)), route = this.pockets.filter((p) => p.kind === 'route'), out: Beacon[] = [];
    for (let i = 0; i < 3 && route.length; i++) {
      const p = route[Math.min(route.length - 1, Math.floor(((i + r.range(0.2, 0.8)) / 3) * route.length))];
      if (out.some((b) => b.pos.distanceTo(p.pos) < p.radius)) continue;
      out.push({ pos: p.pos.clone().addScaledVector(dir(r), p.radius * r.range(0.2, 0.6)), axis: dir(r), phase: r.range(0, Math.PI * 2), rate: r.range(0.55, 1.15), reach: 1450, seed: 1 + r.int(99999), gone: false });
    }
    return out;
  }

  /** High-value Lagrange L4/L5 Trojan salvage clusters orbiting ±60° along Zone 2–3 planets' orbits! */
  private buildTrojans(): Site[] {
    const r = new Rng(hash(this.seed ^ 0x72b6f1, 9, 17, 31));
    const out: Site[] = [];
    const majors = this.systemWorlds.filter((w) => w.kind === 'giant' && (w.zone === 2 || w.zone === 3)).slice(0, 3);
    majors.forEach((m, idx) => {
      const rel = m.pos.clone().sub(STAR);
      const rad = rel.length();
      const up = new Vector3(0, 1, 0);
      const sign = r.next() < 0.5 ? 1 : -1;
      const rot = new Quaternion().setFromAxisAngle(up, sign * (Math.PI / 3));
      const lPos = STAR.clone().add(rel.applyQuaternion(rot).setLength(rad));
      const label = sign > 0 ? 'L4' : 'L5';
      const region = this.regionsNear(lPos, 1)[0].kind;
      const s: Site = {
        id: `trojan-${idx}`, kind: idx % 2 === 0 ? 'graveyard' : 'belt',
        name: `${label} Trojan ${FIELDS[r.int(FIELDS.length)]}`,
        pos: lPos, radius: 0, rocks: [], hulks: [], scrap: [], guns: [], rigs: [], path: [],
        region, guard: r.range(3.2, 5.4), visited: false, gone: false,
      };
      if (s.kind === 'graveyard') this.graveyard(s, r); else this.belt(s, r);
      this.scraps(s, r);
      out.push(s);
      this.pockets.push({ id: `trojan-${idx}`, kind: 'trojan', name: `${m.name} ${label}`, pos: lPos.clone(), radius: 1200 * KM });
    });
    return out;
  }

  cometsNear(at: Vector3, range = 3000 * MM): Comet[] {
    return this.systemComets.filter((c) => !c.gone && c.pos.distanceTo(at) < range + c.tailLen);
  }

  beaconsNear(at: Vector3, range = 600 * KM): Beacon[] {
    return this.systemBeacons.filter((b) => !b.gone && b.pos.distanceTo(at) < range);
  }

  /** Pockets you could reach from here, charted or not. */
  pocketsNear(at: Vector3, range: number): Pocket[] {
    const out = this.pockets.filter((p) => p.pos.distanceTo(at) < range + p.radius);
    if (at.distanceTo(STAR) + range > CHARTED) {
      const lo = [at.x, at.y, at.z].map((v) => Math.floor((v - range) / PLANET_CELL)), hi = [at.x, at.y, at.z].map((v) => Math.floor((v + range) / PLANET_CELL));
      if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) <= 64) for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) for (const p of this.rogue(x, y, z).pockets) if (p.pos.distanceTo(at) < range + p.radius) out.push(p);
    }
    return out;
  }

  /** The pocket a point is in, and how far out toward its edge: 0 in the middle, 1 at the rim. */
  private pocketAt(at: Vector3): { p: Pocket; edge: number } | null {
    let best: { p: Pocket; edge: number } | null = null;
    const far = at.distanceTo(STAR) > CHARTED, list = far ? [...this.pockets, ...this.rogue(Math.floor(at.x / PLANET_CELL), Math.floor(at.y / PLANET_CELL), Math.floor(at.z / PLANET_CELL)).pockets] : this.pockets;
    for (const p of list) {
      const rel = at.clone().sub(p.pos);
      let edge: number;
      if (p.up) { const h = rel.dot(p.up); if (Math.abs(h) > 80 * KM) continue; edge = Math.sqrt(Math.max(0, rel.lengthSq() - h * h)) / p.radius; } else edge = rel.length() / p.radius;
      if (edge < 1 && (!best || edge < best.edge)) best = { p, edge };
    }
    return best;
  }

  private regionCell(x: number, y: number, z: number): Region {
    const id = `${x},${y},${z}`;
    let g = this.regionCells.get(id);
    if (g) return g;
    const r = new Rng(hash(this.seed ^ 0x7a3c19, x, y, z)), home = !x && !y && !z;
    let kind: RegionKind;
    if (home) {
      kind = OPEN_KINDS[r.int(OPEN_KINDS.length)];
    } else if (x === 0 && y === 0 && z === -1) {
      const startKind = this.regionCell(0, 0, 0).kind;
      const alt = COMMON.filter((k) => k !== startKind);
      kind = alt[r.int(alt.length)];
    } else {
      kind = COMMON[r.int(COMMON.length)];
    }
    // In among a world's rings, that's what the place is.
    if (!home) {
      const mid = new Vector3(x * REGION_CELL, y * REGION_CELL, z * REGION_CELL);
      for (const w of this.systemWorlds) if (w.ring && ringSpot(w, mid, REGION_CELL * 0.6)) kind = 'rings';
    }
    const { names } = REGIONS[kind], j = () => (home ? 0 : r.range(-0.24, 0.24));
    g = {
      id, kind, name: names[r.int(names.length)],
      pos: new Vector3((x + j()) * REGION_CELL, (y + j()) * REGION_CELL, (z + j()) * REGION_CELL),
      genome: rollBiomeGenome(kind, r),
    };
    if (this.regionCells.size > 4000) this.regionCells.clear();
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
    // Places long behind you are forgotten; they come out the same if you ever go back.
    if (this.cells.size > 12000) for (const [k, s] of this.cells) if (!s || s.pos.distanceTo(at) > 4000 * KM) this.cells.delete(k);
    if (this.pocketsNear(at, range + CELL).length) for (let x = cx - n; x <= cx + n; x++) for (let y = cy - n; y <= cy + n; y++) for (let z = cz - n; z <= cz + n; z++) {
      const s = this.cell(x, y, z);
      if (s && s.pos.distanceTo(at) < range + s.radius) out.push(s);
    }
    for (const t of this.trojanSites) if (t.pos.distanceTo(at) < range + t.radius) out.push(t);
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
    const first = x === 0 && y === 0 && z === -1, second = x === 0 && y === 0 && z === -2;
    const here = new Vector3((x + 0.5) * CELL, (y + 0.5) * CELL, (z + 0.5) * CELL), found = first || second ? { p: this.pockets[0], edge: 0 } : this.pocketAt(here);
    // Nothing was ever left out here.
    if (!found) return null;
    const ring = found.p.up && found.p.world ? found.p : null, region = ring ? 'rings' : this.regionsNear(here, 1)[0].kind, like = REGIONS[region];
    const thin = 1 - 0.8 * Math.min(1, Math.max(0, (found.edge - 0.7) / 0.3));
    if (!first && !second && r.next() > like.full * thin) return null;
    const pos = new Vector3((x + r.range(0.2, 0.8)) * CELL, (y + r.range(0.2, 0.8)) * CELL, (z + r.range(0.2, 0.8)) * CELL);
    // In the rings everything lies in the one sheet.
    if (ring) pos.addScaledVector(ring.up!, r.range(-0.2, 0.2) * RING_THICK - pos.clone().sub(ring.pos).dot(ring.up!));
    if (first) pos.set(r.range(-16, 16), r.range(-7, 7), r.range(-36, -24)).multiplyScalar(KM);
    let roll = r.next();
    const firstPool: SiteKind[] = ['wreck', 'station', 'graveyard', 'belt'];
    const secondPool: SiteKind[] = ['belt', 'canyon', 'wreck', 'station'];
    const kind: SiteKind = first
      ? firstPool[r.int(firstPool.length)]
      : second
      ? secondPool[r.int(secondPool.length)]
      : (like.kinds.find(([, k]) => (roll -= k) < 0) ?? like.kinds[0])[0];
    const names = { belt: FIELDS, wreck: SHIPS, graveyard: YARDS, canyon: CLEFTS, station: PORTS }[kind];
    const s: Site = { id, kind, name: names[r.int(names.length)], pos, radius: 0, rocks: [], hulks: [], scrap: [], guns: [], rigs: [], path: [], region, guard: r.range(1.5, 4.5), visited: false, gone: false };
    if (kind === 'belt') this.belt(s, r, ring ? new Quaternion().setFromEuler(new Euler(...ring.world!.tilt)) : undefined); else if (kind === 'canyon') this.canyon(s, r); else if (kind === 'wreck') this.wreck(s, r); else if (kind === 'station') this.station(s, r); else this.graveyard(s, r);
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
  private belt(s: Site, r: Rng, plane?: Quaternion) {
    s.radius = r.range(2600, 3600);
    const turn = spin(r), q = plane ?? turn, flat = new Vector3(1, plane ? 0.14 : 0.42, 1).multiplyScalar(s.radius);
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

  /** Forensic disaster scenarios: Mid-Jump Drive Shear, Derelict Dreadnought, or Tidal Moon-Crack. */
  private wreck(s: Site, r: Rng) {
    const pick = r.int(3);
    const q = spin(r), along = new Vector3(0, 0, 1).applyQuaternion(q);
    if (pick === 0) {
      // Mid-Jump Drive Shear: cleanly bisected colossal hull with drifting weapon core in the gap!
      s.scenario = 'driveShear';
      const length = r.range(920, 1280), ship = r.int(1e6), cls = SHIP_CLASSES[r.int(SHIP_CLASSES.length)], girth = girthOf(cls, r) * 1.25;
      s.radius = length * 1.45;
      for (const i of [0, 1]) {
        const bend = new Quaternion().setFromAxisAngle(dir(r), r.range(0.06, 0.28));
        s.hulks.push({ pos: along.clone().multiplyScalar((i ? 1 : -1) * length * 0.72), quat: bend.multiply(q), length, girth, cls, ship, from: i * 0.5, to: (i + 1) * 0.5 });
      }
      this.rocks(s, r, 22, 4, 28, new Vector3(1, 0.7, 1).multiplyScalar(s.radius), q, 1.3);
      // High-value weapons drifting right inside the drive-shear gap!
      for (let i = 0; i < 4; i++) s.guns.push(dir(r).multiplyScalar(length * r.range(0.08, 0.28)));
    } else if (pick === 1) {
      // Derelict Dreadnought: 1.6 km multi-section capital carcass breaking apart with rich armory corridor!
      s.scenario = 'derelictDreadnought';
      const n = 3, length = r.range(1150, 1450), ship = r.int(1e6), cls: HullClass = r.next() < 0.65 ? 'warship' : 'carrier', girth = girthOf(cls, r) * 1.3;
      s.radius = length * 1.9;
      for (let i = 0; i < n; i++) {
        const bend = new Quaternion().setFromAxisAngle(dir(r), r.range(0.02, 0.16));
        s.hulks.push({ pos: along.clone().multiplyScalar((i - 1) * length * 1.12).add(dir(r).multiplyScalar(length * 0.06)), quat: bend.multiply(q), length: length * r.range(0.92, 1), girth, cls, ship, from: i / n, to: (i + 1) / n });
      }
      this.rocks(s, r, 28, 5, 36, new Vector3(1, 0.65, 1).multiplyScalar(s.radius), q, 1.3);
      this.guns(s, r, 5, length * 0.55);
    } else {
      // Tidal Moon-Crack: fractured slabs wedging a trapped mining hauler & live rigs!
      s.scenario = 'tidalCrack';
      const length = r.range(780, 1120), ship = r.int(1e6), cls: HullClass = r.next() < 0.5 ? 'hauler' : 'tanker', girth = girthOf(cls, r) * 1.25;
      s.radius = length * 1.65;
      s.hulks.push({ pos: new Vector3(), quat: q, length, girth, cls, ship, from: 0, to: 1 });
      this.rocks(s, r, 6, 140, 320, new Vector3(1, 0.6, 1).multiplyScalar(s.radius * 0.85), q, 1.25);
      this.rocks(s, r, 38, 6, 36, new Vector3(1, 0.7, 1).multiplyScalar(s.radius), q, 1.25);
      if (s.rocks.length) s.rigs.push({ rock: 0, dir: new Vector3(0.4, 0.8, 0.4).normalize() });
      this.guns(s, r, 4, length * 0.48);
    }
  }

  private graveyard(s: Site, r: Rng) {
    s.scenario = 'convoyAmbush';
    s.radius = r.range(1900, 2600);
    // Lead freighter/tanker surrounded by broken escort warships!
    const leadCls: HullClass = r.next() < 0.5 ? 'freighter' : 'tanker';
    s.hulks.push({ pos: new Vector3(), quat: spin(r), length: r.range(640, 860), girth: girthOf(leadCls, r), cls: leadCls, ship: r.int(1e6), from: 0, to: 1 });
    for (let i = 0, n = (s.region === 'yard' ? 10 : 6) + r.int(4); i < n; i++) {
      const length = r.range(190, 620), cls = i < 3 ? 'warship' : SHIP_CLASSES[r.int(SHIP_CLASSES.length)], half = r.next(), cut = r.range(0.4, 0.62), pos = dir(r).multiplyScalar(s.radius * r.range(0.25, 0.95));
      if (s.hulks.some((h) => h.pos.distanceTo(pos) < (h.length + length) * 0.55)) continue;
      s.hulks.push({ pos, quat: spin(r), length, girth: girthOf(cls, r) * (half < 0.35 ? 1.5 : 1), cls, ship: r.int(1e6), from: half < 0.18 ? cut : 0, to: half >= 0.18 && half < 0.35 ? cut : 1 });
    }
    this.rocks(s, r, 30, 4, 26, new Vector3(1, 1, 1).multiplyScalar(s.radius), spin(r), 1.3);
    this.guns(s, r, 4, s.radius * 0.5);
  }

  /** A port: one great broken wheel-station, long empty, with whoever was docked when the light went out. */
  private station(s: Site, r: Rng) {
    s.scenario = 'brokenWheel';
    const length = r.range(900, 1500), q = spin(r);
    s.radius = length * 1.15;
    s.hulks.push({ pos: new Vector3(), quat: q, length, girth: 0.47, cls: 'station', ship: r.int(1e6), from: 0, to: 1 });
    for (let i = 0; i < 4; i++) {
      const cls = SHIP_CLASSES[r.int(SHIP_CLASSES.length)], long = r.range(160, 420), pos = dir(r).multiplyScalar(length * r.range(0.68, 0.95));
      if (s.hulks.some((h, j) => j && h.pos.distanceTo(pos) < (h.length + long) * 0.55)) continue;
      s.hulks.push({ pos, quat: spin(r), length: long, girth: girthOf(cls, r), cls, ship: r.int(1e6), from: 0, to: 1 });
    }
    this.rocks(s, r, 24, 4, 30, new Vector3(1, 1, 1).multiplyScalar(s.radius), q, 1.3);
    this.guns(s, r, 4, length * 0.42);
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

  /** Every charted world, and whatever unnamed ones drift within sight past the chart's edge. */
  planetsNear(at: Vector3): Planet[] {
    const out = [...this.systemWorlds];
    if (at.distanceTo(STAR) > CHARTED - PLANET_CELL) {
      const c = [at.x, at.y, at.z].map((v) => Math.floor(v / PLANET_CELL));
      for (let x = c[0] - 1; x <= c[0] + 1; x++) for (let y = c[1] - 1; y <= c[1] + 1; y++) for (let z = c[2] - 1; z <= c[2] + 1; z++) out.push(...this.rogue(x, y, z).planets);
    }
    return out;
  }

  /** The stuff of a ring, where you are in one: ice and rock from pebbles to hills, thick where the ring is bright and gone in its gaps. */
  ringRocks(at: Vector3, range: number, worlds: Planet[] = this.systemWorlds): Rock[] {
    const out: Rock[] = [], size = 420, local = new Vector3();
    for (const w of worlds) {
      if (!w.ring || w.gone) continue;
      const tilt = new Quaternion().setFromEuler(new Euler(...w.tilt)), un = tilt.clone().invert();
      local.subVectors(at, w.pos).applyQuaternion(un);
      const rad = Math.hypot(local.x, local.z);
      if (Math.abs(local.y) > RING_THICK / 2 + range || rad < w.ringIn * w.radius - range || rad > w.ringOut * w.radius + range) continue;
      for (let x = Math.floor((local.x - range) / size), x1 = Math.floor((local.x + range) / size); x <= x1; x++) for (let z = Math.floor((local.z - range) / size), z1 = Math.floor((local.z + range) / size); z <= z1; z++) {
        const r = new Rng(hash(this.seed ^ w.seed, x, 77, z)), px = (x + r.next()) * size, pz = (z + r.next()) * size;
        if (r.next() > 0.92 * ringDensity(w, Math.hypot(px, pz) / w.radius)) continue;
        const big = r.next() < 0.035, radius = big ? r.range(55, 150) : 2.5 + 44 * r.next() ** 4;
        out.push({ pos: new Vector3(px, (r.next() + r.next() - 1) * (RING_THICK / 2 - Math.min(radius, 400)), pz).applyQuaternion(tilt).add(w.pos), radius, variant: r.int(ROCK_SHAPES), quat: spin(r) });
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

function placeMoon(m: Planet, time: number) {
  const o = m.orbit!, w = o.parent, a = o.phase + o.rate * time, flat = Math.cos(o.lift) * o.a;
  m.pos.copy(w.pos).addScaledVector(o.ex, Math.cos(a) * flat).addScaledVector(o.ez, Math.sin(a) * flat).addScaledVector(w.axis, Math.sin(o.lift) * o.a);
}

/** Whether a point is in among a world's rings, give or take. */
export function ringSpot(w: Planet, at: Vector3, slack = 0): boolean {
  const rel = at.clone().sub(w.pos), h = rel.dot(w.axis), rad = Math.sqrt(Math.max(0, rel.lengthSq() - h * h));
  return Math.abs(h) < RING_THICK / 2 + slack && rad > w.ringIn * w.radius - slack && rad < w.ringOut * w.radius + slack;
}

/** How much ring there is at a distance from the world's middle, in radii: 0 in a gap, 1 in the thick of it. The picture uses the same sum. */
export function ringDensity(w: Pick<Planet, 'look' | 'ringIn' | 'ringOut'>, radii: number): number {
  const t = (radii - w.ringIn) / (w.ringOut - w.ringIn), l = w.look;
  if (t <= 0 || t >= 1) return 0;
  let d = Math.min(1, t / 0.04) * Math.min(1, (1 - t) / 0.07) * (0.25 + 0.75 * Math.min(1, t / 0.22));
  let ripple = 0.72;
  for (const [f, ph, amp] of l.ringWaves) ripple += amp * Math.sin(f * t + ph);
  for (const [at, wide, deep] of l.ringGaps) d *= 1 - deep * Math.exp(-(((t - at) / wide) ** 2));
  return Math.min(1, Math.max(0, d * ripple));
}

const GIANTS: [RGB, RGB, RGB][] = [
  [[0.36, 0.24, 0.15], [0.74, 0.64, 0.50], [0.56, 0.42, 0.28]],
  [[0.26, 0.16, 0.12], [0.68, 0.56, 0.44], [0.52, 0.28, 0.18]],
  [[0.28, 0.23, 0.17], [0.70, 0.62, 0.48], [0.46, 0.38, 0.30]],
  [[0.18, 0.26, 0.34], [0.54, 0.64, 0.72], [0.34, 0.46, 0.54]],
  [[0.32, 0.20, 0.14], [0.64, 0.48, 0.36], [0.48, 0.36, 0.28]],
  [[0.30, 0.17, 0.20], [0.72, 0.52, 0.46], [0.58, 0.34, 0.24]],
  [[0.22, 0.24, 0.16], [0.66, 0.66, 0.46], [0.44, 0.40, 0.24]],
];
const ICE: [RGB, RGB, RGB][] = [
  [[0.14, 0.28, 0.48], [0.46, 0.66, 0.82], [0.22, 0.42, 0.62]],
  [[0.10, 0.32, 0.36], [0.48, 0.74, 0.72], [0.20, 0.48, 0.52]],
  [[0.16, 0.20, 0.44], [0.50, 0.56, 0.84], [0.30, 0.34, 0.66]],
  [[0.18, 0.34, 0.34], [0.62, 0.78, 0.70], [0.30, 0.52, 0.46]],
];
const SEAS: RGB[] = [[0.03, 0.09, 0.22], [0.02, 0.13, 0.17], [0.07, 0.07, 0.20], [0.10, 0.05, 0.04]];
const LANDS: [RGB, RGB][] = [[[0.42, 0.36, 0.27], [0.16, 0.24, 0.12]], [[0.50, 0.30, 0.18], [0.30, 0.20, 0.12]], [[0.38, 0.38, 0.34], [0.22, 0.26, 0.20]], [[0.46, 0.40, 0.22], [0.20, 0.14, 0.22]]];
const ROCKS: [RGB, RGB, RGB][] = [
  [[0.19, 0.17, 0.155], [0.48, 0.43, 0.37], [0.32, 0.25, 0.19]],
  [[0.15, 0.15, 0.16], [0.44, 0.44, 0.45], [0.26, 0.25, 0.25]],
  [[0.24, 0.14, 0.09], [0.52, 0.34, 0.22], [0.36, 0.22, 0.13]],
  [[0.20, 0.19, 0.12], [0.56, 0.52, 0.34], [0.38, 0.32, 0.16]],
  [[0.30, 0.31, 0.33], [0.74, 0.76, 0.80], [0.46, 0.44, 0.40]],
];
/** Roll how a world looks. Nothing here is picked whole from a list: lists are only where the rolling starts. */
function rollLook(arch: PlanetArchetype, r: Rng): WorldLook {
  const j = (c: RGB, s: number): RGB => [c[0] * r.range(1 - s, 1 + s), c[1] * r.range(1 - s, 1 + s), c[2] * r.range(1 - s, 1 + s)];
  const mix = (a: RGB, b: RGB, k: number): RGB => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const two = <T>(list: T[]): [T, T, number] => [list[r.int(list.length)], list[r.int(list.length)], r.next()];
  const blend = (list: [RGB, RGB, RGB][], s: number): [RGB, RGB, RGB] => { const [a, b, k] = two(list); return [j(mix(a[0], b[0], k), s), j(mix(a[1], b[1], k), s), j(mix(a[2], b[2], k), s)]; };
  const look: WorldLook = {
    palette: blend(ROCKS, 0.14), air: [0.2, 0.45, 1], airDepth: 0, haze: [1, 0.95, 0.9], hazeDepth: 0, scaleHeight: 0.002,
    bands: 0, shear: 0, storms: 0, cloud: 0, sea: 0, caps: 0, lava: 0, spin: (Math.PI * 2) / r.range(2200, 4200) * (r.next() < 0.15 ? -1 : 1),
    at: [r.next(), r.next(), r.next()],
    ringTint: mix([0.86, 0.82, 0.76], [0.56, 0.42, 0.31], r.next() ** 1.4), ringDepth: r.range(0.5, 1.7),
    ringGaps: Array.from({ length: 2 + r.int(4) }, () => [r.range(0.12, 0.95), r.range(0.008, 0.05), r.range(0.55, 1)] as [number, number, number]),
    ringWaves: [[r.range(9, 22), r.range(0, 6.28), r.range(0.1, 0.3)], [r.range(34, 80), r.range(0, 6.28), r.range(0.08, 0.24)], [r.range(140, 420), r.range(0, 6.28), r.range(0.05, 0.16)]],
  };
  if (arch === 'gasGiant' || arch === 'iceGiant') {
    look.palette = blend(arch === 'gasGiant' ? GIANTS : ICE, 0.12);
    look.bands = r.range(5, 16); look.shear = r.range(0.4, 1.4); look.storms = r.int(5);
    look.air = arch === 'iceGiant' ? j([0.22, 0.5, 1], 0.2) : j(mix([0.6, 0.62, 0.7], [0.3, 0.5, 0.95], r.next()), 0.15);
    look.airDepth = r.range(0.5, 1.2); look.haze = j(mix(look.palette[1], [1, 1, 1], 0.4), 0.08); look.hazeDepth = r.range(0.25, 0.9);
    look.scaleHeight = r.range(0.0009, 0.0016); look.caps = r.range(0, 0.45);
  } else if (arch === 'terrestrial') {
    const [land, sea, k] = [LANDS[r.int(LANDS.length)], SEAS[r.int(SEAS.length)], r.next()], other = LANDS[r.int(LANDS.length)];
    look.palette = [j(sea, 0.2), j(mix(land[0], other[0], k), 0.14), j(mix(land[1], other[1], k), 0.18)];
    look.sea = r.range(0.34, 0.66); look.cloud = r.range(0.2, 0.7); look.caps = r.range(0.05, 0.4); look.storms = r.int(4);
    // Mostly blue skies; now and then a world with dust or methane in the air.
    look.air = r.next() < 0.75 ? j([0.19, 0.44, 1], 0.14) : j(mix([1, 0.56, 0.3], [0.5, 0.9, 0.6], r.next()), 0.15);
    look.airDepth = r.range(0.7, 1.5); look.hazeDepth = r.range(0.15, 0.6); look.scaleHeight = r.range(0.0018, 0.003);
  } else if (arch === 'molten') {
    look.palette = [j([0.08, 0.075, 0.08], 0.2), j([0.22, 0.19, 0.17], 0.2), j([0.30, 0.22, 0.16], 0.2)];
    look.lava = r.range(0.35, 1); look.air = j([1, 0.55, 0.25], 0.2); look.airDepth = r.range(0.05, 0.3); look.haze = j([1, 0.7, 0.45], 0.1); look.hazeDepth = r.range(0.1, 0.5); look.scaleHeight = r.range(0.002, 0.004);
  } else if (arch === 'barren') {
    // A little thin air on some, as on Mars.
    if (r.next() < 0.45) { look.air = j(mix([1, 0.6, 0.36], [0.4, 0.55, 1], r.next()), 0.15); look.airDepth = r.range(0.05, 0.22); look.haze = j([1, 0.8, 0.6], 0.1); look.hazeDepth = r.range(0.05, 0.3); }
    look.caps = r.next() < 0.5 ? r.range(0.04, 0.22) : 0;
  } else {
    // Moons: grey rock, or ice, or sulphur, or rust; one in a dozen under a thick orange haze.
    const kind = r.next();
    if (kind < 0.25) look.palette = [j([0.42, 0.44, 0.48], 0.1), j([0.82, 0.84, 0.88], 0.08), j([0.50, 0.40, 0.32], 0.15)];
    else if (kind < 0.4) look.palette = [j([0.36, 0.28, 0.10], 0.15), j([0.78, 0.70, 0.34], 0.12), j([0.56, 0.24, 0.10], 0.2)];
    if (kind > 0.4 && kind < 0.5) look.lava = r.range(0.15, 0.5);
    if (r.next() < 0.085) { look.air = j([1, 0.62, 0.28], 0.12); look.airDepth = r.range(0.6, 1.1); look.haze = j([0.9, 0.6, 0.3], 0.1); look.hazeDepth = r.range(0.9, 1.6); look.scaleHeight = r.range(0.006, 0.012); }
    look.spin *= 0.4;
  }
  return look;
}
