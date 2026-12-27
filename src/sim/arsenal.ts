import { Rng } from './rng';
import { T } from '../tuning';
import type { BarrelMod, MakerId, PayloadMod, WeaponKind, WeaponSpec } from './types';

export const ALL_WEAPONS: readonly WeaponKind[] = [
  'flak', 'rail', 'mine', 'rotary', 'swarm', 'lance', 'arc', 'mortar', 'repeater', 'harpoon',
];

export const BARRELS: readonly BarrelMod[] = ['twin', 'burst', 'choke', 'scatter', 'overclock', 'ricochet'];
export const PAYLOADS: readonly PayloadMod[] = ['incendiary', 'cryo', 'emp', 'ap', 'concussive'];
export const MAKERS: readonly MakerId[] = ['vanguard', 'kestrel', 'aegis', 'corsair'];

export interface MakerProfile {
  id: MakerId;
  name: string;
  short: string;
  /** Primary & accent hull coats (linear RGB) for the 3D Forge. */
  coat: [number, number, number];
  accent: [number, number, number];
  lamp: [number, number, number];
  heatMult: number;
  ammoMult: number;
  rateMult: number;
  damageMult: number;
  speedMult: number;
  spreadMult: number;
  siphon: number;
}

export const MAKER_PROFILES: Record<MakerId, MakerProfile> = {
  vanguard: {
    id: 'vanguard', name: 'Vanguard Orbital', short: 'VGD',
    coat: [0.11, 0.125, 0.155], accent: [0.24, 0.27, 0.31], lamp: [0.65, 0.86, 1.0],
    heatMult: 0.78, ammoMult: 1.0, rateMult: 1.0, damageMult: 1.05, speedMult: 1.08, spreadMult: 0.76, siphon: 0,
  },
  kestrel: {
    id: 'kestrel', name: 'Kestrel Heavy', short: 'KST',
    coat: [0.22, 0.165, 0.082], accent: [0.27, 0.22, 0.11], lamp: [0.92, 0.56, 0.12],
    heatMult: 0.94, ammoMult: 1.38, rateMult: 0.95, damageMult: 1.04, speedMult: 1.0, spreadMult: 1.02, siphon: 0,
  },
  aegis: {
    id: 'aegis', name: 'Aegis Fleetworks', short: 'AEG',
    coat: [0.16, 0.19, 0.21], accent: [0.12, 0.24, 0.30], lamp: [0.22, 0.72, 0.95],
    heatMult: 0.92, ammoMult: 1.08, rateMult: 1.0, damageMult: 1.0, speedMult: 1.22, spreadMult: 0.92, siphon: 2.2,
  },
  corsair: {
    id: 'corsair', name: 'Corsair Kitbash', short: 'CRS',
    coat: [0.21, 0.088, 0.068], accent: [0.28, 0.125, 0.065], lamp: [1.0, 0.16, 0.06],
    heatMult: 1.15, ammoMult: 0.95, rateMult: 1.24, damageMult: 1.16, speedMult: 1.04, spreadMult: 1.15, siphon: 0,
  },
};

export interface ChassisStats {
  ammo: number;
  cooldown: number;
  damage: number;
  pellets: number;
  speed: number;
  life: number;
  spread: number;
  heat: number;
  recoil: number;
  range: number;
  blastRadius: number;
}

export const CHASSIS: Record<WeaponKind, ChassisStats> = {
  flak:     { ammo: T.flak.ammo, cooldown: T.flak.cooldown, damage: T.flak.damage, pellets: T.flak.pellets, speed: T.flak.speed, life: T.flak.life, spread: T.flak.spread, heat: T.heat.flak, recoil: T.flak.recoil, range: 165, blastRadius: 0 },
  rail:     { ammo: T.rail.ammo, cooldown: 0.25, damage: T.rail.damage, pellets: 1, speed: 999, life: 0.5, spread: 0, heat: T.heat.rail, recoil: T.rail.recoil, range: T.rail.length, blastRadius: 0 },
  mine:     { ammo: T.mine.ammo, cooldown: T.mine.cooldown, damage: T.mine.blast, pellets: 1, speed: T.mine.speed, life: T.mine.life, spread: 0, heat: T.heat.mine, recoil: 4, range: 180, blastRadius: T.mine.blastRadius },
  rotary:   { ammo: 28, cooldown: 0.085, damage: 1.85, pellets: 1, speed: 460, life: 0.85, spread: 0.026, heat: 0.048, recoil: 2.2, range: 360, blastRadius: 0 },
  swarm:    { ammo: 5, cooldown: 0.62, damage: 3.1, pellets: 6, speed: 245, life: 1.9, spread: 0.24, heat: 0.28, recoil: 7, range: 390, blastRadius: 0 },
  lance:    { ammo: 12, cooldown: 0.24, damage: 8.2, pellets: 1, speed: 999, life: 0.3, spread: 0, heat: 0.145, recoil: 3.5, range: 460, blastRadius: 0 },
  arc:      { ammo: 7, cooldown: 0.46, damage: 11.5, pellets: 1, speed: 999, life: 0.3, spread: 0, heat: 0.22, recoil: 4.5, range: 265, blastRadius: 0 },
  mortar:   { ammo: 5, cooldown: 0.72, damage: 24, pellets: 1, speed: 172, life: 2.1, spread: 0.015, heat: 0.32, recoil: 14, range: 340, blastRadius: 34 },
  repeater: { ammo: 18, cooldown: 0.145, damage: 3.6, pellets: 1, speed: 525, life: 0.92, spread: 0.012, heat: 0.078, recoil: 3.8, range: 440, blastRadius: 0 },
  harpoon:  { ammo: 6, cooldown: 0.56, damage: 16.5, pellets: 1, speed: 495, life: 0.85, spread: 0.008, heat: 0.24, recoil: 18, range: 400, blastRadius: 0 },
};

const BARREL_TAG: Record<BarrelMod, string> = {
  standard: '', twin: 'TWIN', burst: 'BURST', choke: 'CHOKE', scatter: 'WIDE', overclock: 'OC', ricochet: 'RICO',
};
const PAYLOAD_TAG: Record<PayloadMod, string> = {
  standard: '', incendiary: 'BURN', cryo: 'CRYO', emp: 'EMP', ap: 'AP', concussive: 'KINETIC',
};

export interface EffectiveStats extends ChassisStats {
  ricochet: number;
  burn: number;
  cryo: number;
  emp: number;
  ap: number;
  knockback: number;
  siphon: number;
}

/** Deterministic procedural weapon blueprint from the 10 × 6 × 5 × 4 = 1,200 matrix. */
export function rollWeaponSpec(kind: WeaponKind, seed: number, overclocked = false): WeaponSpec {
  const r = new Rng((seed ^ 0x6b2f91) >>> 0);
  const maker = MAKERS[r.int(MAKERS.length)];
  const barrel = BARRELS[r.int(BARRELS.length)];
  const payload = PAYLOADS[r.int(PAYLOADS.length)];
  const tag = [PAYLOAD_TAG[payload], BARREL_TAG[barrel], MAKER_PROFILES[maker].short].filter(Boolean).join(' ');
  return { kind, barrel, payload, maker, seed, overclocked, tag };
}

/** Compute effective combat numbers for any slot or blueprint. Unmodified classic weapons return exact T[kind] values. */
export function resolveStats(kind: WeaponKind, spec?: WeaponSpec): EffectiveStats {
  const base = CHASSIS[kind];
  const out: EffectiveStats = { ...base, ricochet: 0, burn: 0, cryo: 0, emp: 0, ap: 0, knockback: 1, siphon: 0 };
  if (!spec) return out;

  const mk = MAKER_PROFILES[spec.maker];
  out.ammo = Math.max(1, Math.round(out.ammo * mk.ammoMult));
  out.cooldown /= mk.rateMult;
  out.damage *= mk.damageMult;
  out.speed *= mk.speedMult;
  out.spread *= mk.spreadMult;
  out.heat *= mk.heatMult;
  out.siphon = mk.siphon;

  switch (spec.barrel) {
    case 'twin':
      out.pellets = kind === 'flak' || kind === 'swarm' ? Math.round(out.pellets * 1.4) : 2;
      out.damage *= kind === 'flak' || kind === 'swarm' ? 0.82 : 0.62;
      out.spread = Math.max(out.spread, 0.018) * 1.12;
      out.heat *= 1.12;
      break;
    case 'burst':
      out.cooldown *= 0.78;
      out.ammo = Math.round(out.ammo * 1.18);
      break;
    case 'choke':
      out.spread *= 0.45;
      out.speed *= 1.18;
      out.range *= 1.22;
      out.damage *= 1.08;
      break;
    case 'scatter':
      out.pellets = Math.max(3, Math.round(out.pellets * 1.5));
      out.damage *= kind === 'flak' || kind === 'swarm' ? 0.84 : 0.52;
      out.spread = Math.max(out.spread * 1.55, 0.065);
      break;
    case 'overclock':
      out.damage *= 1.26;
      out.cooldown *= 0.84;
      out.heat *= 1.28;
      break;
    case 'ricochet':
      out.ricochet = 1;
      out.speed *= 1.1;
      break;
  }

  switch (spec.payload) {
    case 'incendiary': out.burn = 3.6; break;
    case 'cryo': out.cryo = 3.2; break;
    case 'emp': out.emp = 1.75; break;
    case 'ap': out.ap = 1.75; break;
    case 'concussive': out.knockback = 2.4; out.recoil *= 1.15; break;
  }

  if (spec.overclocked) {
    out.damage *= 1.22;
    out.ammo = Math.round(out.ammo * 1.25);
    out.heat *= 0.88;
  }
  return out;
}

export const weaponMaxAmmo = (kind: WeaponKind, spec?: WeaponSpec) => resolveStats(kind, spec).ammo;

/** Pick a role-matched procedural weapon chassis for an enemy or salvage rack in Open Space. */
export function pickOpenWeapon(role: 'raider' | 'lancer' | 'sapper' | 'warden' | 'interceptor' | 'gunship' | 'hulk' | 'capital' | 'salvage', r: Rng): WeaponKind {
  const pools: Record<typeof role, WeaponKind[]> = {
    raider: ['flak', 'flak', 'rotary', 'repeater'],
    interceptor: ['rotary', 'repeater', 'swarm'],
    lancer: ['rail', 'rail', 'lance', 'harpoon'],
    sapper: ['mine', 'mine', 'mortar', 'arc'],
    warden: ['arc', 'flak', 'lance'],
    gunship: ['swarm', 'mortar', 'rotary', 'arc', 'harpoon', 'flak'],
    hulk: ['rail', 'lance', 'mortar', 'mine', 'swarm'],
    capital: ['flak', 'rotary', 'lance', 'mortar', 'swarm', 'arc'],
    salvage: [...ALL_WEAPONS],
  };
  const list = pools[role];
  return list[r.int(list.length)];
}

export const makerFromSeed = (seed: number): MakerId => MAKERS[Math.abs(seed ^ 0x3a91c) % MAKERS.length];
