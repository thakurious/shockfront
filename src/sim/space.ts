import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { Rng } from './rng';
import { CLIFF_SHAPES, ROCK_SHAPES, shapeOf } from './rockShape';

/** 1 u is 3 m. */
export const KM = 1000 / 3;
/** Where the star was. Every run begins this far from it. */
export const STAR = new Vector3(0.16, 0.2, 1).normalize().multiplyScalar(870 * KM);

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
  { zone: 1, maxKm: 3200, name: 'Inner Scorched Belt' },
  { zone: 2, maxKm: 8200, name: 'Temperate Colony Belt' },
  { zone: 3, maxKm: 16800, name: 'Outer Gas Giant Belt' },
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
}
export type PlanetArchetype = 'molten' | 'barren' | 'terrestrial' | 'gasGiant' | 'iceGiant' | 'moon';
export interface Planet {
  pos: Vector3;
  radius: number;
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
export interface Comet { pos: Vector3; velDir: Vector3; radius: number; tailLen: number; seed: number; gone: boolean }
/** A rotating collapsed pulsar / magnetar relay beacon sweeping twin ionizing radiation cones. */
export interface Beacon { pos: Vector3; axis: Vector3; phase: number; rate: number; reach: number; seed: number; gone: boolean }

const CELL = 150 * KM;
const COMMON: RegionKind[] = ['slate', 'dust', 'dust', 'ice', 'ice', 'yard', 'canyon', 'rings', 'plasma', 'plasma', 'void'];
const OPEN_KINDS: RegionKind[] = ['slate', 'dust', 'ice', 'plasma', 'void', 'yard'];
const BASE_GENOME: Record<RegionKind, { gas: [number, number, number]; air: [number, number, number]; more: number; veil: number; cooling: number; shieldRegen: number; tag: string }> = {
  slate:  { gas: [0.96, 1.00, 1.06], air: [0.96, 1.00, 1.06], more: 0.00, veil: 1.05, cooling: 1.0,  shieldRegen: 1.0,  tag: '' },
  dust:   { gas: [1.75, 1.38, 1.02], air: [1.28, 1.02, 0.78], more: 0.11, veil: 2.05, cooling: 0.92, shieldRegen: 1.0,  tag: 'DUST STEALTH' },
  ice:    { gas: [0.80, 1.04, 1.18], air: [0.86, 1.06, 1.18], more: 0.04, veil: 1.25, cooling: 1.85, shieldRegen: 1.0,  tag: 'CRYO COOL 1.8x' },
  yard:   { gas: [1.06, 0.98, 0.90], air: [1.08, 1.02, 0.94], more: 0.04, veil: 1.38, cooling: 1.0,  shieldRegen: 1.0,  tag: 'HIGH SALVAGE' },
  canyon: { gas: [1.18, 1.00, 0.84], air: [1.16, 1.00, 0.86], more: 0.04, veil: 1.55, cooling: 1.0,  shieldRegen: 1.0,  tag: 'BLAST COVER' },
  rings:  { gas: [0.98, 0.97, 1.08], air: [0.95, 0.96, 1.06], more: -0.05, veil: 0.95, cooling: 1.15, shieldRegen: 1.0, tag: 'RING SHOAL' },
  plasma: { gas: [0.82, 1.06, 1.28], air: [0.84, 1.02, 1.24], more: 0.07, veil: 1.50, cooling: 1.0,  shieldRegen: 1.35, tag: 'ION SHIELD +35%' },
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
    cooling: b.cooling,
    shieldRegen: b.shieldRegen,
    quiet: REGIONS[kind].quiet * r.range(0.88, 1.12),
    tag: b.tag,
  };
}
const PLANET_CELL = 4200 * KM;
const REGION_CELL = 900 * KM;
const STAR_NAMES = ['Vela', 'Cygnus', 'Carina', 'Acheron', 'Kestrel', 'Ophiuchus', 'Sable', 'Boreal', 'Thule', 'Cinder'];
const STAR_NUMS = ['Prime', 'Majoris', 'IV', 'VII', 'IX', 'Omega', 'Ultima'];
/** Minimum Hill-sphere spacing between any two major planets so giants NEVER crowd the same vista. */
export const hillClearance = (rA: number, rB: number) => Math.max(10 * (rA + rB), 2400 * KM);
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
  /** The dying central star's physical genome for this run. */
  readonly starGenome: StarGenome;
  /** Vast radial orbital chart of planets & coplanar moons spanning ~22,000 km outward from STAR. */
  readonly systemWorlds: Planet[];
  /** Seeded active comets with star-aligned dual ion/dust tails across the system. */
  readonly systemComets: Comet[];
  /** Seeded rotating pulsar/magnetar relay beacons across Zones 2–4. */
  readonly systemBeacons: Beacon[];
  /** High-value Lagrange L4/L5 Trojan salvage clusters orbiting ±60° along major planets' orbits. */
  readonly trojanSites: Site[];
  /** Outer Heliopause Escape Gate at the edge of the dying star system (~18,500–23,500 km from STAR). */
  readonly escapeGate: EscapeGate;

  constructor(readonly seed: number) {
    this.starGenome = this.buildStarGenome();
    this.systemWorlds = this.buildSystemChart();
    this.systemComets = this.buildComets();
    this.systemBeacons = this.buildBeacons();
    this.trojanSites = this.buildTrojans();
    const away = STAR.clone().negate().normalize();
    this.escapeGate = {
      pos: STAR.clone().addScaledVector(away, this.starGenome.escapeDist),
      radius: 175,
      name: `${this.starGenome.name} Heliopause Gate`,
    };
  }

  private buildStarGenome(): StarGenome {
    const r = new Rng(hash(this.seed ^ 0x4b1d93, 1, 2, 3));
    const classes: StarClass[] = ['supergiant', 'wolfRayet', 'hypergiant'];
    const cls = classes[r.int(classes.length)];
    const name = `${STAR_NAMES[r.int(STAR_NAMES.length)]} ${STAR_NUMS[r.int(STAR_NUMS.length)]}`;
    const escapeDist = r.range(18500, 23500) * KM;
    if (cls === 'wolfRayet') {
      return { cls, name, rimTint: [0.58, 0.84, 1.12], coreTint: [1.45, 0.68, 0.24], ashScale: r.range(0.88, 1.04), escapeDist };
    }
    if (cls === 'hypergiant') {
      return { cls, name, rimTint: [0.68, 0.78, 0.94], coreTint: [1.55, 0.56, 0.16], ashScale: r.range(1.06, 1.24), escapeDist };
    }
    return { cls, name, rimTint: [0.52, 0.72, 0.96], coreTint: [1.62, 0.64, 0.20], ashScale: r.range(0.95, 1.12), escapeDist };
  }

  /**
   * Generates a vast, physically plausible star system radially outward from STAR:
   * - Zone 1 (1,450–2,300 km): Inner scorched molten/barren world (NO volatile rings!).
   * - Zone 2 (3,000–5,800 km): Temperate rocky/terrestrial worlds with coplanar moons.
   * - Zone 3 (6,800–13,600 km): 1–2 colossal Gas Giants separated by Hill spheres (>= 3,600 km apart), Roche-limit rings, coplanar equatorial moons.
   * - Zone 4 (14,800–21,500 km): Cold Ice Giants & outer cryo-worlds approaching the Heliopause.
   * Every seed produces a genuinely unique opening vista while strictly honoring orbital & Hill-sphere physics.
   */
  private buildSystemChart(): Planet[] {
    const r = new Rng(hash(this.seed ^ 0x51ed27, 7, 13, 29));
    const worlds: Planet[] = [];
    const majors: Planet[] = [];

    // Orthonormal basis centered on the radial escape axis away from STAR (through player spawn at 0,0,0).
    const away = STAR.clone().negate().normalize();
    const refUp = Math.abs(away.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const uAxis = new Vector3().crossVectors(refUp, away).normalize();
    const vAxis = new Vector3().crossVectors(away, uAxis).normalize();

    const addMajor = (pos: Vector3, radius: number, archetype: PlanetArchetype, ring: boolean, zone: number, moonCount: number) => {
      // Strictly enforce Hill-sphere separation between ALL major planets across the entire system!
      if (majors.some((o) => o.pos.distanceTo(pos) < hillClearance(o.radius, radius))) return;
      const tilt: [number, number, number] = [r.range(0.22, 0.56), r.range(-0.35, 0.35), r.range(-0.42, 0.42)];
      const pSeed = 1 + r.int(999999);
      const planet: Planet = { pos, radius, kind: 'giant', archetype, seed: pSeed, ring, tilt, zone, gone: false };
      majors.push(planet);
      worlds.push(planet);

      // Build the planet's exact equatorial plane basis from its axial tilt so moons orbit coplanar with rings!
      const qTilt = new Quaternion().setFromEuler(new Euler(...tilt));
      const eqX = new Vector3(1, 0, 0).applyQuaternion(qTilt);
      const eqY = new Vector3(0, 1, 0).applyQuaternion(qTilt);
      const eqZ = new Vector3(0, 0, 1).applyQuaternion(qTilt);
      const localMoons: Planet[] = [];
      let orbitMult = ring ? r.range(3.55, 4.15) : r.range(2.65, 3.25);

      for (let i = 0; i < moonCount; i++) {
        const mr = Math.min(radius * 0.28, r.range(14, 38) * KM);
        const angle = r.range(0, Math.PI * 2);
        const incl = r.range(-0.045, 0.045); // ±2.5° coplanar equatorial inclination!
        const dist = radius * orbitMult;
        const mp = pos.clone()
          .addScaledVector(eqX, Math.cos(angle) * Math.cos(incl) * dist)
          .addScaledVector(eqZ, Math.sin(angle) * Math.cos(incl) * dist)
          .addScaledVector(eqY, Math.sin(incl) * dist);
        if (localMoons.every((m) => m.pos.distanceTo(mp) > (m.radius + mr) * 2.6)) {
          const moon: Planet = { pos: mp, radius: mr, kind: 'moon', archetype: 'moon', seed: 1 + r.int(999999), ring: false, tilt: [0, 0, 0], zone, parentSeed: pSeed, gone: false };
          localMoons.push(moon);
          worlds.push(moon);
        }
        // Orbital resonance spacing (roughly 1 : 1.55 : 2.35)
        orbitMult *= r.range(1.42, 1.68);
      }
    };

    const placeOnShell = (radialKm: number, spreadRad: number, radiusKm: number, archetype: PlanetArchetype, ring: boolean, zone: number, moons: number) => {
      for (let tries = 0; tries < 14; tries++) {
        const az = r.range(0, Math.PI * 2);
        // Keep opening & corridor worlds framed cleanly off the escape axis (never dead-blocking spawn at 0,0,0)
        const cone = r.range(spreadRad * 0.35, spreadRad);
        const dirV = away.clone().multiplyScalar(Math.cos(cone))
          .addScaledVector(uAxis, Math.cos(az) * Math.sin(cone))
          .addScaledVector(vAxis, Math.sin(az) * Math.sin(cone))
          .normalize();
        const pos = STAR.clone().addScaledVector(dirV, radialKm * KM);
        if (pos.length() < 480 * KM) continue; // never spawn on top of the player!
        const before = majors.length;
        addMajor(pos, radiusKm * KM, archetype, ring, zone, moons);
        if (majors.length > before) break;
      }
    };

    // Zone 1 — Inner Scorched Belt (visible ahead on launch, unique per seed; NEVER volatile ice rings!)
    const z1Arch: PlanetArchetype = r.next() < 0.62 ? 'molten' : 'barren';
    placeOnShell(r.range(1580, 2020), 0.34, r.range(85, 132), z1Arch, false, 1, r.next() < 0.65 ? 1 : 0);

    // Zone 2 — Temperate / Colony Belt (2 widely spaced rocky/terrestrial worlds across 3,800–7,400 km)
    placeOnShell(r.range(3900, 4650), 0.38, r.range(95, 148), r.next() < 0.65 ? 'terrestrial' : 'barren', false, 2, 1 + r.int(2));
    placeOnShell(r.range(6400, 7300), 0.42, r.range(105, 155), r.next() < 0.55 ? 'terrestrial' : 'barren', false, 2, 1 + r.int(2));

    // Zone 3 — Outer Gas Giant Belt (2 colossal gas giants separated by >= 4,500 km; ringed with coplanar moons!)
    placeOnShell(r.range(9600, 10800), 0.34, r.range(180, 235), 'gasGiant', true, 3, 2 + r.int(2));
    placeOnShell(r.range(14800, 16200), 0.36, r.range(168, 225), 'gasGiant', r.next() < 0.55, 3, 1 + r.int(3));

    // Zone 4 — Ice Giant & Kuiper Frontier (cold slate-cyan giants approaching the outer Heliopause ~24,000 km)
    placeOnShell(r.range(18800, 20400), 0.38, r.range(138, 182), 'iceGiant', r.next() < 0.45, 4, 1 + r.int(2));
    placeOnShell(r.range(22400, 24200), 0.40, r.range(125, 172), 'iceGiant', false, 4, 1 + r.int(2));

    return worlds;
  }

  /** Seeded active comets streaming dual ion & dust tails across Zones 1–4. */
  private buildComets(): Comet[] {
    const r = new Rng(hash(this.seed ^ 0x3c81e5, 4, 8, 15));
    const away = STAR.clone().negate().normalize();
    const refUp = Math.abs(away.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const uAxis = new Vector3().crossVectors(refUp, away).normalize();
    const vAxis = new Vector3().crossVectors(away, uAxis).normalize();
    const out: Comet[] = [];
    const shells = [1320, 3200, 7800, 13200, 18500];
    for (let i = 0; i < shells.length; i++) {
      const az = r.range(0, Math.PI * 2), cone = r.range(0.14, 0.34);
      const dirV = away.clone().multiplyScalar(Math.cos(cone)).addScaledVector(uAxis, Math.cos(az) * Math.sin(cone)).addScaledVector(vAxis, Math.sin(az) * Math.sin(cone)).normalize();
      const pos = STAR.clone().addScaledVector(dirV, (shells[i] + r.range(-260, 260)) * KM);
      if (this.systemWorlds.some((w) => w.pos.distanceTo(pos) < w.radius * 4.5)) continue;
      const tangent = new Vector3().crossVectors(dirV, dir(r)).normalize();
      out.push({ pos, velDir: tangent, radius: r.range(2.2, 4.8) * KM, tailLen: r.range(75, 165) * KM, seed: 1 + r.int(99999), gone: false });
    }
    return out;
  }

  /** Rare rotating collapsed pulsar / magnetar relay beacons sweeping twin radiation cones. */
  private buildBeacons(): Beacon[] {
    const r = new Rng(hash(this.seed ^ 0x91d4a7, 5, 11, 23));
    const away = STAR.clone().negate().normalize();
    const refUp = Math.abs(away.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const uAxis = new Vector3().crossVectors(refUp, away).normalize();
    const vAxis = new Vector3().crossVectors(away, uAxis).normalize();
    const out: Beacon[] = [];
    for (const km of [2400, 6200, 12400]) {
      const az = r.range(0, Math.PI * 2), cone = r.range(0.08, 0.24);
      const dirV = away.clone().multiplyScalar(Math.cos(cone)).addScaledVector(uAxis, Math.cos(az) * Math.sin(cone)).addScaledVector(vAxis, Math.sin(az) * Math.sin(cone)).normalize();
      const pos = STAR.clone().addScaledVector(dirV, (km + r.range(-200, 200)) * KM);
      if (this.systemWorlds.some((w) => w.pos.distanceTo(pos) < w.radius * 4)) continue;
      out.push({ pos, axis: dir(r), phase: r.range(0, Math.PI * 2), rate: r.range(0.55, 1.15), reach: 1450, seed: 1 + r.int(99999), gone: false });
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
    });
    return out;
  }

  cometsNear(at: Vector3, range = 2400 * KM): Comet[] {
    return this.systemComets.filter((c) => !c.gone && c.pos.distanceTo(at) < range + c.tailLen);
  }

  beaconsNear(at: Vector3, range = 600 * KM): Beacon[] {
    return this.systemBeacons.filter((b) => !b.gone && b.pos.distanceTo(at) < range);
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
    const { names } = REGIONS[kind], j = () => (home ? 0 : r.range(-0.24, 0.24));
    g = {
      id, kind, name: names[r.int(names.length)],
      pos: new Vector3((x + j()) * REGION_CELL, (y + j()) * REGION_CELL, (z + j()) * REGION_CELL),
      genome: rollBiomeGenome(kind, r),
    };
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
    const here = new Vector3((x + 0.5) * CELL, (y + 0.5) * CELL, (z + 0.5) * CELL), region = this.regionsNear(here, 1)[0].kind, like = REGIONS[region];
    if (!first && !second && r.next() > like.full) return null;
    const pos = new Vector3((x + r.range(0.2, 0.8)) * CELL, (y + r.range(0.2, 0.8)) * CELL, (z + r.range(0.2, 0.8)) * CELL);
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

  /** Worlds: physically spaced orbital chart + sparse distant rim dwarfs, strictly obeying Hill-sphere separation. */
  planetsNear(at: Vector3): Planet[] {
    const out: Planet[] = [];
    const seenRange = 3600 * KM;
    // 1. Primary radial Star-System Chart worlds (deterministic from any arrival direction!)
    for (const p of this.systemWorlds) {
      if (p.pos.distanceTo(at) < seenRange + p.radius * 4) out.push(p);
    }
    // 2. Sparse deep-rim / off-axis worlds if the pilot flies far away from the main ecliptic corridor
    const c = [at.x, at.y, at.z].map((v) => Math.floor(v / PLANET_CELL));
    for (let x = c[0] - 1; x <= c[0] + 1; x++) for (let y = c[1] - 1; y <= c[1] + 1; y++) for (let z = c[2] - 1; z <= c[2] + 1; z++) {
      const key = `${x},${y},${z}`;
      let ps = this.planetCells.get(key);
      if (!ps) {
        const r = new Rng(hash(this.seed ^ 0x6a9f31, x, y, z));
        ps = [];
        // Rare rogue/rim dwarf world well outside the inner scorched belt
        if (r.next() < 0.22) {
          const pos = new Vector3((x + r.range(0.25, 0.75)) * PLANET_CELL, (y + r.range(0.25, 0.75)) * PLANET_CELL, (z + r.range(0.25, 0.75)) * PLANET_CELL);
          const distStar = pos.distanceTo(STAR);
          if (distStar > 2600 * KM) {
            const radius = r.range(85, 165) * KM;
            const arch: PlanetArchetype = distStar > 13000 * KM ? 'iceGiant' : distStar > 6500 * KM ? 'gasGiant' : 'barren';
            const ring = arch === 'gasGiant' && r.next() < 0.45;
            const tilt: [number, number, number] = [r.range(0.2, 0.55), r.range(-0.3, 0.3), r.range(-0.4, 0.4)];
            const pSeed = 1 + r.int(999999);
            if (this.systemWorlds.every((o) => o.kind !== 'giant' || o.pos.distanceTo(pos) >= hillClearance(o.radius, radius))) {
              ps.push({ pos, radius, kind: 'giant', archetype: arch, seed: pSeed, ring, tilt, zone: 5, gone: false });
            }
          }
        }
        this.planetCells.set(key, ps);
      }
      for (const p of ps) {
        if (p.pos.distanceTo(at) < seenRange + p.radius * 4 && out.every((o) => o.kind !== 'giant' || o.pos.distanceTo(p.pos) >= hillClearance(o.radius, p.radius))) out.push(p);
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
