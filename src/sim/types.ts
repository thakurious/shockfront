import type { Quaternion, Vector3 } from 'three';

export type WeaponKind = 'rail' | 'flak' | 'mine';
export type ModuleKind = WeaponKind | 'core' | 'plate';

export interface Input {
  dYaw: number;
  dPitch: number;
  forward: number; // -1..1
  strafe: number; // -1..1
  drift: boolean;
  dash: boolean;
  tether: boolean;
  fire: [boolean, boolean];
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
}

export type EnemyType = 'raider' | 'hulk';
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
  mineCd: number;
  ramHitCd: number;
  dead: boolean;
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
  kind: 'pulse' | 'pellet';
  target: Module | null;
}

export interface Mine {
  id: number;
  pos: Vector3;
  vel: Vector3;
  owner: number;
  arm: number;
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
}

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
  slots: [Slot | null, Slot | null];
  dead: boolean;
}

/** Things that happened during a step. Rendering, sound and UI react to these. */
export type SimEvent =
  | { t: 'pulse'; pos: Vector3; dir: Vector3 }
  | { t: 'flak'; pos: Vector3; dir: Vector3; owner: number }
  | { t: 'rail'; path: Vector3[]; owner: number; power: number }
  | { t: 'mineLaunch'; pos: Vector3; owner: number }
  | { t: 'mineArm'; pos: Vector3 }
  | { t: 'blast'; pos: Vector3; radius: number; kind: 'mine' | 'bomb' }
  | { t: 'spark'; pos: Vector3; dir: Vector3; kind: 'hull' | 'rock' | 'shield' }
  | { t: 'crack'; pos: Vector3; kind: ModuleKind }
  | { t: 'rip'; pos: Vector3; dir: Vector3; kind: ModuleKind; score: number }
  | { t: 'kill'; pos: Vector3; vel: Vector3; enemy: EnemyType; score: number; how: string }
  | { t: 'equip'; kind: WeaponKind; slot: number }
  | { t: 'critical'; slot: number }
  | { t: 'throw'; pos: Vector3; bomb: boolean }
  | { t: 'impact'; pos: Vector3; radius: number }
  | { t: 'tetherFire' } | { t: 'tetherLatch'; pos: Vector3 } | { t: 'tetherMiss' } | { t: 'tetherCut' } | { t: 'catch' }
  | { t: 'dash'; pos: Vector3; dir: Vector3 }
  | { t: 'driftStart' } | { t: 'driftKick'; power: number }
  | { t: 'telegraph'; pos: Vector3; kind: 'rail' | 'flak' | 'mine' }
  | { t: 'hurt'; from: Vector3; amount: number; hull: boolean }
  | { t: 'spawn'; pos: Vector3; enemy: EnemyType }
  | { t: 'wave'; n: number }
  | { t: 'waveClear'; n: number }
  | { t: 'dead' };
