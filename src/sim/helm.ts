import { Quaternion, Vector3 } from 'three';

/**
 * How the player's ship flies in open space. Everything here is in the ship's own frame: there is no "up" in space, and
 * nothing below knows where the camera is, so a view from outside and a view from the cockpit fly exactly the same.
 *
 * Tuned for weighty, crisp space dogfighting: pitch and yaw both have real authority so you can track targets smoothly
 * without involuntary barrel-rolling; roll is fast and explicit (with optional auto-roll-into-turns); and turning peaks
 * in the mid-speed sweet spot without crippling agility at full burn.
 */
export const HELM = {
  /** Fastest turning, radians a second: about 76°/s pitch, 55°/s yaw, 135°/s roll. */
  rate: { pitch: 1.32, yaw: 0.96, roll: 2.35 },
  /** Crisp thruster torque with strong counter-thrust damping so the nose settles without overshoot (PIO). */
  torque: { pitch: 4.8, yaw: 3.8, roll: 8.5, stop: 1.85 },
  answer: 9.2,
  /** Speeds between which the ship turns best, as a share of full speed, and what's left outside them. */
  sweet: { from: 0.30, to: 0.72, still: 0.80, full: 0.84, over: 0.65 },
  sliding: 1.22,
  travel: 0.45,
  /** How far off the nose the guns can gimbal, radians, sideways and up. */
  lead: { x: 0.24, y: 0.18 },
  /** Hand movement, in radians of mouse, from the middle of the stick to its edge. */
  throw: 0.38,
  dead: 0.04,
  /** When auto-roll is enabled, sideways stick past this threshold leans into the turn. */
  rollFrom: 0.28,
  /** u/s and u/s². Full speed is about 240 m/s. */
  speed: { full: 80, reverse: 30, side: 44 },
  push: { main: 54, retro: 42, side: 44, slide: 46, boost: 285 },
  boost: { time: 0.42, most: 160, cooldown: 1.6 },
  lever: 0.95,
  kick: { time: 0.5, speed: 42, charge: 1 },
};

const clamp = (x: number, most: number) => Math.max(-most, Math.min(most, x));
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const turn = new Quaternion(), axis = new Vector3();

/** What's left of the ship's turning at a speed: best in the middle of the range, slightly softer at extremes. */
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

  /**
   * The hand moves the stick; the stick asks for a turn; the thrusters do what they can about it.
   * `relative`: smoothly centers the virtual stick when the mouse stops moving (zero overshoot, zero hunting for center).
   * `autoRoll`: optionally banks the hull into horizontal turns (Elite-style); off by default to prevent dizziness.
   */
  steer(dx: number, dy: number, roll: number, speed: number, k: { sliding: boolean; travel: boolean; relative?: boolean; autoRoll?: boolean }, dt: number) {
    const h = HELM, s = this.stick;
    s.x += dx / h.throw; s.y += dy / h.throw;
    const far = Math.hypot(s.x, s.y);
    if (far > 1) { s.x /= far; s.y /= far; }
    this.idle = dx || dy ? 0 : this.idle + dt;
    if (k.relative) {
      // Relative mouse mode: stops cleanly when you stop moving the mouse, while keeping full ship weight & inertia.
      const decay = this.idle > 0.03 ? 8.5 : 1.8;
      const f = Math.exp(-decay * dt);
      s.x *= f; s.y *= f;
      if (Math.hypot(s.x, s.y) < 0.008 && this.idle > 0.05) { s.x = 0; s.y = 0; }
    } else if (this.idle > 0.12 && far < 0.16) {
      const f = Math.exp(-8 * dt); s.x *= f; s.y *= f;
    }

    const ease = (v: number) => { const a = Math.abs(v); return a <= h.dead ? 0 : Math.sign(v) * ((a - h.dead) / (1 - h.dead)) ** 1.18; };
    const can = k.travel ? h.travel : k.sliding ? h.sliding : agility(speed);
    const side = k.autoRoll ? Math.abs(s.x) - h.rollFrom : -1;
    const lean = side > 0 ? Math.sign(s.x) * (side / (1 - h.rollFrom)) ** 1.45 * 0.52 : 0;
    this.toward('x', ease(s.y) * h.rate.pitch * can, h.torque.pitch, dt);
    this.toward('y', -ease(s.x) * h.rate.yaw * can, h.torque.yaw, dt);
    this.toward('z', -clamp(lean + roll, 1) * h.rate.roll * Math.max(can, k.travel ? 0 : 0.85), h.torque.roll, dt);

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
