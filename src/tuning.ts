/**
 * Every number that decides how the game feels, in one place.
 * Press ` (backquote) in game to change most of these live.
 * Units: distance in "u" (the player's ship is about 5u long), time in seconds.
 */
export const T = {
  flight: {
    forward: 74, // top speed holding W
    cruise: 24, // speed with no keys held
    reverse: 26,
    strafe: 52,
    grip: 2.7, // how fast velocity follows the stick when not drifting
    overspeedDecay: 0.7, // how slowly speed above the target bleeds off
    driftThrust: 34, // acceleration available while drifting
    driftDrag: 0.06,
    kickSpeed: 42, // extra speed when leaving a fully charged drift
    kickChargeTime: 1.0,
    dashSpeed: 135,
    dashTime: 0.17,
    dashCooldown: 1.5,
  },
  player: {
    radius: 1.7,
    shield: 100,
    hull: 3,
    hullGrace: 1.1, // invulnerable after losing a hull segment
    shieldOnRip: 45,
    shieldOnKill: 8,
  },
  aim: {
    assistDeg: 6.5, // pulse cannon picks targets inside this cone
    railAssistDeg: 2.5,
    range: 340,
  },
  pulse: { rate: 11, damage: 1, speed: 410, life: 0.9 },
  rail: { ammo: 5, chargeTime: 0.55, damage: 18, length: 680, width: 1.6, recoil: 16 },
  flak: { ammo: 8, cooldown: 0.42, pellets: 12, damage: 1.7, speed: 340, life: 0.46, spread: 0.085, recoil: 20, clearRange: 90 },
  mine: { ammo: 3, cooldown: 0.7, speed: 85, arm: 0.45, life: 3.6, radius: 78, pull: 5200, blast: 18, blastRadius: 26, railBend: 7 },
  tether: {
    range: 140,
    coneDeg: 13,
    speed: 520,
    ripBase: 0.75, // strain per second just from holding on
    ripPull: 0.03, // extra strain per u/s of pulling away
    breakLength: 190,
    reelSpeed: 175,
    throwSpeed: 210,
    swingReel: 6,
    swingRelease: 1.12,
  },
  thrown: { damage: 13, bombDamage: 26, bombRadius: 30 },
  raider: {
    speed: 60, accel: 2.0, turn: 5, gunArmor: 4, core: 11, windup: 0.45,
    pellets: 7, pelletSpeed: 115, pelletLife: 0.95, pelletDamage: 6, spread: 0.13, fireRange: 58,
  },
  hulk: {
    speed: 20, accel: 0.9, turn: 1.1, gunArmor: 13, plateArmor: 12, core: 70,
    aimTime: 1.35, lockTime: 0.38, railCooldown: 3.4, railDamage: 45, mineCooldown: 8, ripCoreDamage: 21,
  },
  /** A sector is a corridor: you arrive at one end, the jump rings are at the other, and the front comes up behind. */
  sector: { length: 1000, radius: 290, asteroids: 38, wreckage: 44, gateRadius: 24, gateSpread: 150, arriveSpeed: 120, arriveGrace: 1.6, shieldOnJump: 60 },
  front: {
    gap: 520, // head start on arrival
    speed: 14,
    perSector: 1.05, // extra speed for each sector after the first
    riskFar: 260, riskMid: 150, riskNear: 75, // closer than each of these is worth one more multiplier
    burnRange: 32, // closer than this the shield burns
    burnEvery: 0.3, burnDamage: 6, insideDamage: 24,
    fear: 120, // ships turn away from it inside this distance
  },
  /** Filled by kills, rips and simply surviving. Full opens the jump rings. */
  drive: { raider: 0.032, hulk: 0.1, rip: 0.028, perSecond: 0.006 },
  /** Hot guns hit harder and wear out twice as fast. Being near the front keeps them warm. */
  heat: { cool: 0.22, ambient: 0.5, warm: 0.3, hot: 0.7, damage: 1.5, rail: 0.38, flak: 0.22, mine: 0.4 },
  groups: { first: 2, perSector: 0.85, perGroup: 0.7, lull: 2.6, every: 22, maxAlive: 14 },
  score: { raider: 100, hulk: 600, rip: 50, jump: 250, chainTime: 5.5, chainPerMult: 3, maxMult: 8 },
};
