import type { Quaternion, Vector3 } from 'three';
import type { SectorKind } from './sectors';
import type { HullClass, RegionKind } from './space';

export type WeaponKind = 'rail' | 'flak' | 'mine' | 'rotary' | 'swarm' | 'lance' | 'arc' | 'mortar' | 'repeater' | 'harpoon';
export type ModuleKind = WeaponKind | 'core' | 'plate' | 'emitter';
export type BarrelMod = 'standard' | 'twin' | 'burst' | 'choke' | 'scatter' | 'overclock' | 'ricochet';
export type PayloadMod = 'standard' | 'incendiary' | 'cryo' | 'emp' | 'ap' | 'concussive';
export type MakerId = 'vanguard' | 'kestrel' | 'aegis' | 'corsair';

export interface WeaponSpec {
  kind: WeaponKind;
  barrel: BarrelMod;
  payload: PayloadMod;
  maker: MakerId;
  seed: number;
  overclocked?: boolean;
  tag: string;
}

/** One entry per weapon mount: inner left, inner right, outer left, outer right. */
export type Four<T> = [T, T, T, T];

export interface Input {
  dYaw: number;
  dPitch: number;
  forward: number; // -1..1
  strafe: number; // -1..1
  drift: boolean;
  dash: boolean;
  tether: boolean;
  fire: Four<boolean>;
  /** Open space only: light or cut the travel burn. */
  travel?: boolean;
  /** Open space only. Roll right, thrust up, and the throttle put straight to a setting. */
  roll?: number;
  rise?: number;
  throttle?: number;
}

export interface Module {
  id: number;
  kind: ModuleKind;
  local: Vector3;
  world: Vector3;
  radius: number;
  armor: number;
  maxArmor: number;
  cracked: boolean;
  flash: number;
  /** Big ships only: which way it looks out of the hull, and seconds until this gun fires again. */
  out?: Vector3;
  cd?: number;
  /** Optional procedural weapon blueprint (Open Space 10-chassis modular arsenal). */
  spec?: WeaponSpec;
}

export type EnemyType = 'raider' | 'lancer' | 'sapper' | 'warden' | 'interceptor' | 'gunship' | 'hulk' | 'capital';
/** How a capital ship fights: walls of flak from its sides, wings of raiders, or one enormous gun along its spine. */
export type CapitalStyle = 'broadside' | 'carrier' | 'lance';
export interface Capital { name: string; style: CapitalStyle; cls: HullClass; length: number; girth: number }
export type EnemyState = 'approach' | 'windup' | 'break' | 'circle' | 'hold' | 'ram';

export interface Enemy {
  id: number;
  type: EnemyType;
  pos: Vector3;
  vel: Vector3;
  quat: Quaternion;
  radius: number;
  core: number;
  maxCore: number;
  modules: Module[];
  state: EnemyState;
  timer: number;
  bursts: number;
  goal: Vector3;
  age: number;
  railCd: number;
  railAim: number; // 0 = not aiming, otherwise counts up to aimTime
  railDir: Vector3;
  /** Seconds from taking aim to firing, and how long before that the aim stops following you. */
  aimTime: number;
  lockTime: number;
  mineCd: number;
  ramHitCd: number;
  dead: boolean;
  /** Turning speed, radians a second about each world axis. Only heavy ships use it. */
  spin: Vector3;
  /** What it was built from. No two are the same. */
  look: number;
  /** Everything it carries is within this distance of its middle. */
  reach: number;
  /** The warden covering it, if any: it takes a fraction of the damage until that ship's emitter is gone. */
  guard: number;
  capital: Capital | null;
  /** A hull too long to be one ball. */
  hull: { at: Vector3; world: Vector3; r: number }[] | null;
  /** Status timers from procedural payloads (incendiary burn DoT, cryo chill slow, EMP stall). */
  burn?: number;
  chill?: number;
  emp?: number;
}

/** A loose physical thing: wreckage, a torn-off module, or a thrown bomb. */
export interface Body {
  id: number;
  shape: 'chunk' | 'plate' | WeaponKind;
  pos: Vector3;
  vel: Vector3;
  quat: Quaternion;
  spin: Vector3;
  radius: number;
  life: number;
  weapon: WeaponKind | null;
  spec?: WeaponSpec;
  charge: number; // fraction of ammo left if it's a weapon
  held: boolean;
  thrown: number; // seconds left during which it deals throw damage
  bomb: boolean;
  target: Module | null;
  dead: boolean;
}

export interface Shot {
  pos: Vector3;
  vel: Vector3;
  life: number;
  damage: number;
  owner: number; // 0 = player, otherwise enemy id
  kind: 'pulse' | 'pellet' | 'rotary' | 'missile' | 'mortar' | 'repeater' | 'harpoon';
  target: Module | null;
  /** Optional target enemy for homing micro-missiles. */
  homing?: Enemy | null;
  /** Splash blast radius on impact (plasma mortar). */
  blast?: number;
  /** Remaining bounces on asteroid/hull impact. */
  ricochet?: number;
  /** Payload effects. */
  payload?: PayloadMod;
  knockback?: number;
  siphon?: number;
}

export interface Mine {
  id: number;
  pos: Vector3;
  vel: Vector3;
  owner: number;
  arm: number;
  power: number; // above 1 when launched from a hot gun
  life: number;
  dead: boolean;
}

export interface Asteroid {
  pos: Vector3;
  radius: number;
  variant: number;
  quat: Quaternion;
}

export interface Slot {
  kind: WeaponKind;
  ammo: number;
  max: number;
  cooldown: number;
  charge: number;
  heat: number; // 0..1
  spec?: WeaponSpec;
}

/** A jump ring at the far end of a sector, and where it leads. */
export interface Gate { id: number; pos: Vector3; to: SectorKind }

export type TetherMode = 'idle' | 'fly' | 'rip' | 'reel' | 'hold' | 'swing';

export interface Tether {
  mode: TetherMode;
  t: number; // travel progress 0..1 while flying
  tip: Vector3;
  strain: number; // 0..1 while ripping
  length: number;
  enemy: Enemy | null;
  module: Module | null;
  body: Body | null;
  anchor: Vector3; // swing point, relative to `enemy` if there is one
}

export interface Player {
  pos: Vector3;
  vel: Vector3;
  yaw: number;
  pitch: number;
  shield: number;
  hull: number;
  grace: number;
  drifting: boolean;
  driftCharge: number;
  dashTime: number;
  dashCd: number;
  dashDir: Vector3;
  pulseCd: number;
  quiet: number; // pulse cannon stays silent while this is above zero
  slots: Four<Slot | null>;
  burn: number; // time until the front next bites
  dead: boolean;
}

/** What hurt the player, so the interface can say so. */
export type HurtCause = 'flak' | 'rail' | 'mine' | 'ram' | 'rock' | 'front';

/** Things that happened during a step. Rendering, sound and UI react to these. */
export type SimEvent =
  | { t: 'pulse'; pos: Vector3; dir: Vector3 }
  | { t: 'flak'; pos: Vector3; dir: Vector3; owner: number; hot: boolean; weapon?: WeaponKind }
  | { t: 'rail'; path: Vector3[]; owner: number; power: number; hot: boolean; beam?: 'rail' | 'lance' | 'arc' }
  | { t: 'mineLaunch'; pos: Vector3; owner: number }
  | { t: 'mineArm'; pos: Vector3 }
  | { t: 'blast'; pos: Vector3; radius: number; kind: 'mine' | 'bomb' | 'mortar' }
  /** Something struck something. `dir` points back the way it came; `on` is the ship that was hit and `by` what hit it. */
  | { t: 'spark'; pos: Vector3; dir: Vector3; kind: 'hull' | 'rock' | 'shield'; on?: number; by?: Shot['kind'] | 'rail' | 'lance' | 'arc'; mine?: boolean }
  | { t: 'crack'; pos: Vector3; kind: ModuleKind }
  | { t: 'rip'; pos: Vector3; dir: Vector3; kind: ModuleKind; score: number }
  | { t: 'kill'; pos: Vector3; vel: Vector3; enemy: EnemyType; id: number; score: number; how: string }
  | { t: 'equip'; kind: WeaponKind; slot: number }
  | { t: 'critical'; slot: number }
  | { t: 'throw'; pos: Vector3; bomb: boolean }
  | { t: 'impact'; pos: Vector3; radius: number }
  | { t: 'tetherFire' } | { t: 'tetherLatch'; pos: Vector3 } | { t: 'tetherMiss' } | { t: 'tetherCut' } | { t: 'catch' }
  | { t: 'dash'; pos: Vector3; dir: Vector3 }
  | { t: 'driftStart' } | { t: 'driftKick'; power: number }
  | { t: 'telegraph'; pos: Vector3; kind: 'rail' | 'flak' | 'mine' }
  | { t: 'hurt'; from: Vector3; amount: number; hull: boolean; cause: HurtCause }
  | { t: 'spawn'; pos: Vector3; enemy: EnemyType }
  /** You've arrived somewhere. `mended` is hull sections gained on the way. */
  | { t: 'sector'; n: number; kind: SectorKind; mended: number; moved: Vector3 }
  | { t: 'group'; n: number }
  | { t: 'driveReady' }
  | { t: 'jump'; to: SectorKind; risk: number; score: number }
  /** The front reached a ship. Nobody gets anything for it. */
  | { t: 'burnt'; pos: Vector3; enemy: EnemyType; id: number }
  /** Open space only. Everything near you was moved by this much, to keep numbers small. */
  | { t: 'shift'; by: Vector3 }
  | { t: 'travel'; state: 'spool' | 'on' | 'off'; why: 'you' | 'near' | 'hit' | 'ambush' }
  | { t: 'place'; name: string; kind: string }
  /** You've crossed into another stretch of space. */
  | { t: 'region'; name: string; kind: RegionKind }
  /** The front reached somewhere. It's gone for good. */
  | { t: 'taken'; name: string; world: boolean; pos: Vector3; radius: number }
  /** A pressure wave thrown off the front: launched, then as it goes through you. */
  | { t: 'wave'; hit: boolean; power: number }
  /** A named ship has come for you, or given up, or been broken. */
  | { t: 'capital'; ship: Capital; state: 'arrive' | 'gone' | 'killed'; mended: number }
  /** Everyone guarding a place is dead. */
  | { t: 'cleared'; name: string; mended: number; critical?: boolean }
  /** Entered a new radial orbital zone or breached the outer Heliopause Escape Gate. */
  | { t: 'zone'; zone: number; name: string }
  | { t: 'escaped'; system: string; time: number; score: number }
  | { t: 'dead' };
