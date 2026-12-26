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
    assistDeg: 5.5, // pulse cannon picks targets inside this cone
    railAssistDeg: 2.2,
    range: 240,
  },
  pulse: { rate: 11, damage: 1, speed: 330, life: 0.85 },
  rail: { ammo: 5, chargeTime: 0.55, damage: 18, length: 620, width: 1.5, recoil: 16 },
  flak: { ammo: 8, cooldown: 0.42, pellets: 12, damage: 1.7, speed: 290, life: 0.26, spread: 0.1, recoil: 20, clearRange: 70 },
  mine: { ammo: 3, cooldown: 0.7, speed: 75, arm: 0.45, life: 3.6, radius: 78, pull: 5200, blast: 18, blastRadius: 26, railBend: 7 },
  tether: {
    range: 105,
    coneDeg: 11,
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
  arena: { radius: 400, asteroids: 42, wreckage: 46 },
  waves: { first: 2, perWave: 1.5, rest: 3.2, maxAlive: 14 },
  score: { raider: 100, hulk: 600, rip: 50, chainTime: 5.5, chainPerMult: 3, maxMult: 8 },
};
