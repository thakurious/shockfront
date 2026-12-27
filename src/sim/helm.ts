import { Quaternion, Vector3 } from 'three';

/**
 * How the player's ship flies in open space. Everything here is in the ship's own frame: there is no "up" in space, and
 * nothing below knows where the camera is, so a view from outside and a view from the cockpit fly exactly the same.
 *
 * Learnt from Elite Dangerous: roll is quick, pitch is moderate and yaw is weak, so hard turns are rolled into and then
 * pulled; a ship turns best at about half speed; and the thrusters have limits, so it slides through a tight turn.
 */
export const HELM = {
  /** Fastest turning, radians a second: about 63, 25 and 126 degrees. */
  rate: { pitch: 1.1, yaw: 0.44, roll: 2.2 },
  /** How hard the thrusters can start a turn, radians a second squared. Stopping one is easier, because the computer helps. */
  torque: { pitch: 3.0, yaw: 1.7, roll: 7.5, stop: 1.5 },
  answer: 7,
  /** Speeds between which the ship turns best, as a share of full speed, and what's left of its turning outside them. */
  sweet: { from: 0.38, to: 0.62, still: 0.68, full: 0.7, over: 0.5 },
  sliding: 1.2,
  travel: 0.42,
  /** How far off the nose the guns can point, radians, sideways and up. */
  lead: { x: 0.3, y: 0.21 },
  /** Hand movement, in radians of mouse, from the middle of the stick to its edge. */
  throw: 0.42,
  dead: 0.05,
  /** Past this much stick, going sideways also rolls the ship into the turn. */
  rollFrom: 0.14,
  /** u/s and u/s². Full speed is about 220 m/s. */
  speed: { full: 74, reverse: 26, side: 34 },
  push: { main: 48, retro: 36, side: 30, slide: 40, boost: 270 },
  boost: { time: 0.42, most: 150, cooldown: 1.7 },
  lever: 0.95,
  kick: { time: 0.5, speed: 40, charge: 1 },
};

const clamp = (x: number, most: number) => Math.max(-most, Math.min(most, x));
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const turn = new Quaternion(), axis = new Vector3();

/** What's left of the ship's turning at a speed: best in the middle of the range, worse when crawling or flat out. */
export function agility(speed: number): number {
  const s = HELM.sweet, k = speed / HELM.speed.full;
  if (k < s.from) return s.still + (1 - s.still) * smooth(0, s.from, k);
  if (k <= s.to) return 1;
  return k < 1 ? 1 + (s.full - 1) * smooth(s.to, 1, k) : s.full + (s.over - s.full) * smooth(1, 2, k);
}

export class Helm {
  readonly quat = new Quaternion();
  /** Where the pilot is holding the stick: x right, y up, never further than 1 from the middle. */
  readonly stick = { x: 0, y: 0 };
  /** Turning speed about the ship's own axes, radians a second: x nose up, y nose left, z rolling left. */
  readonly rate = new Vector3();
  /** What the small thrusters are doing right now, -1 to 1: turning, and pushing (x right, y up, z back). For whoever draws them. */
  readonly twist = new Vector3();
  readonly shove = new Vector3();
  /** -1 to 1. Stays where it's put. */
  throttle = 0.5;
  /** The lever stops at zero for a moment on its way to reverse. */
  private notch = 0;
  private idle = 0;

  /** The hand moves the stick; the stick asks for a turn; the thrusters do what they can about it. */
  steer(dx: number, dy: number, roll: number, speed: number, k: { sliding: boolean; travel: boolean }, dt: number) {
    const h = HELM, s = this.stick;
    s.x += dx / h.throw; s.y += dy / h.throw;
    const far = Math.hypot(s.x, s.y);
    if (far > 1) { s.x /= far; s.y /= far; }
    // Let go near the middle and it settles there, so flying straight takes no care.
    this.idle = dx || dy ? 0 : this.idle + dt;
    if (this.idle > 0.12 && far < 0.13) { const f = Math.exp(-7 * dt); s.x *= f; s.y *= f; }

    const ease = (v: number) => { const a = Math.abs(v); return a <= h.dead ? 0 : Math.sign(v) * ((a - h.dead) / (1 - h.dead)) ** 1.25; };
    const can = k.travel ? h.travel : k.sliding ? h.sliding : agility(speed), side = Math.abs(s.x) - h.rollFrom;
    const lean = side > 0 ? Math.sign(s.x) * (side / (1 - h.rollFrom)) ** 1.35 * 0.8 : 0;
    this.toward('x', ease(s.y) * h.rate.pitch * can, h.torque.pitch, dt);
    this.toward('y', -ease(s.x) * h.rate.yaw * can, h.torque.yaw, dt);
    this.toward('z', -clamp(lean + roll, 1) * h.rate.roll * Math.max(can, k.travel ? 0 : 0.8), h.torque.roll, dt);

    const most = this.rate.length();
    if (most > 1e-6) this.quat.multiply(turn.setFromAxisAngle(axis.copy(this.rate).divideScalar(most), most * dt)).normalize();
  }

  private toward(a: 'x' | 'y' | 'z', want: number, torque: number, dt: number) {
    const now = this.rate[a], stopping = Math.abs(want) < Math.abs(now) || want * now < 0, most = torque * (stopping ? HELM.torque.stop : 1);
    const by = clamp((want - now) * HELM.answer, most);
    this.rate[a] = now + by * dt;
    this.twist[a] = by / most;
  }

  lever(by: number, dt: number) {
    if (!by) { this.notch = 0; return; }
    const was = this.throttle, next = clamp(was + by * HELM.lever * dt, 1);
    if (was > 0 && next <= 0) { this.throttle = 0; this.notch = 0.28; return; }
    if (was === 0 && by < 0 && this.notch > 0) { this.notch -= dt; return; }
    this.throttle = next;
  }

  /** Thrown about by something hitting the ship. `from` is the way it came from, in the ship's frame. */
  jolt(from: Vector3, much: number) {
    this.rate.x += (from.y * 0.5 - Math.abs(from.z) * 0.25) * much;
    this.rate.y += from.x * much * 0.35;
    this.rate.z += from.x * much * 1.3;
  }

  face(yaw: number, pitch: number) {
    this.quat.setFromAxisAngle(axis.set(0, 1, 0), yaw).multiply(turn.setFromAxisAngle(axis.set(1, 0, 0), pitch));
    this.rate.set(0, 0, 0);
    this.stick.x = this.stick.y = 0;
  }
}
