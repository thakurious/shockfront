import { Vector3 } from 'three';
import { findTetherTarget } from './tether';
import type { Input } from './types';
import { isHot } from './weapons';
import { segHit, type World } from './world';

const d = new Vector3();
const ahead = new Vector3();

/**
 * Plays the game with the same inputs a person has. Used behind the title screen and by the tests,
 * so "can the loop be played start to finish" is checked every time.
 */
export class Bot {
  private hold = 0;
  private wasTether = false;

  private delay = 0;
  private running = false;

  /** `sloppy` 0 plays tightly; 1 aims loosely, reacts late and doesn't dodge sight lines, like a first-time player. */
  constructor(private sloppy = 0) {}

  think(w: World, dt: number): Input {
    const p = w.player, t = w.tether;
    const out: Input = { dYaw: 0, dPitch: 0, forward: 1, strafe: Math.sin(w.time * 0.9) > 0 ? 1 : -1, drift: false, dash: false, tether: false, fire: [false, false, false, false] };
    if (p.dead) return out;

    // Look at: a cracked part, else a loose gun, else the nearest enemy.
    let goal: Vector3 | null = null, best = Infinity;
    const consider = (pos: Vector3, bias: number) => {
      const s = pos.distanceTo(p.pos) + bias;
      if (s < best) { best = s; goal = pos; }
    };
    for (const e of w.enemies) for (const m of e.modules) consider(m.world, m.cracked && m.kind !== 'core' ? -60 : m.kind === 'plate' ? 30 : 0);
    if (p.slots.includes(null)) for (const b of w.bodies) if (b.weapon && b.pos.distanceTo(p.pos) < 90) consider(b.pos, 10);
    // Get clear of the front before it bites, and leave as soon as the rings open.
    const near = 90 - 50 * this.sloppy;
    this.running = w.gap < (this.running ? near + 130 : near);
    const leave = w.drive >= 1;
    if (leave) goal = w.gates.reduce((x, g) => (g.pos.distanceTo(p.pos) < x.pos.distanceTo(p.pos) ? g : x)).pos;
    else if (this.running) goal = ahead.set(p.pos.x * 0.8, p.pos.y * 0.8, p.pos.z - 200);
    if (t.mode === 'rip') goal = t.module!.world;
    if (!goal) d.set(-p.pos.x * 0.3, -p.pos.y * 0.3, -200);
    else d.subVectors(goal, w.eye);
    const dist = d.length() || 1;

    const miss = this.sloppy * 0.13;
    w.steerTo(out, d.divideScalar(dist), Math.sin(w.time * 2.1) * miss, Math.sin(w.time * 1.7 + 2) * miss, (4.2 - 2 * this.sloppy) * dt, 0.2 - 0.12 * this.sloppy);

    if (leave || this.running) {
      // Swerve round whatever rock is in the way.
      const rock = w.asteroids.find((a) => segHit(p.pos, ahead.copy(p.pos).addScaledVector(p.vel, 1.1), a.pos, a.radius + 6) >= 0);
      out.strafe = rock ? (d.subVectors(p.pos, rock.pos).dot(w.right) >= 0 ? 1 : -1) : 0;
    } else if (dist < 45) out.forward = -1;
    // Don't back into the front.
    if (out.forward < 0 && w.gap < 60) out.forward = 0;
    if (t.mode === 'rip') { out.forward = -1; out.tether = true; }
    else if (t.mode === 'fly') out.tether = true;
    else if (t.mode === 'hold') out.tether = !this.wasTether && !!w.assist;
    else if (t.mode === 'idle' && !this.wasTether) {
      const x = findTetherTarget(w);
      if (x && (x.kind === 'module' || (x.kind === 'body' && (x.body.weapon ? p.slots.includes(null) : !!w.assist)))) {
        if ((this.delay += dt) > this.sloppy * 0.6) { out.tether = true; this.delay = 0; }
      } else this.delay = 0;
    }
    this.wasTether = out.tether;

    out.drift = !leave && !this.running && Math.sin(w.time * 0.7) > 0.75;
    out.dash = this.sloppy < 0.5 && w.enemies.some((e) => e.railAim > e.aimTime - 0.3) && p.dashCd <= 0;

    this.hold += dt;
    for (let i = 0; i < p.slots.length; i++) {
      const s = p.slots[i];
      if (!s || !w.assist) continue;
      if (s.kind === 'rail' && s.ammo > 0) out.fire[i] = s.charge < 1;
      else if (s.kind === 'flak' && s.ammo > 0) out.fire[i] = dist < 60 && (this.sloppy > 0.5 || !isHot(s) || w.gap < 200);
      else if (s.ammo > 0 && s.kind !== 'mine') out.fire[i] = dist < 340 && (!isHot(s) || w.gap < 200);
      else out.fire[i] = this.hold % 1.2 < 0.1;
    }
    return out;
  }
}
