import { Vector3 } from 'three';
import { findTetherTarget } from './tether';
import type { Input } from './types';
import type { World } from './world';

const d = new Vector3();

/**
 * Plays the game with the same inputs a person has. Used behind the title screen and by the tests,
 * so "can the loop be played start to finish" is checked every time.
 */
export class Bot {
  private hold = 0;
  private wasTether = false;

  private delay = 0;

  /** `sloppy` 0 plays tightly; 1 aims loosely, reacts late and doesn't dodge sight lines, like a first-time player. */
  constructor(private sloppy = 0) {}

  think(w: World, dt: number): Input {
    const p = w.player, t = w.tether;
    const out: Input = { dYaw: 0, dPitch: 0, forward: 1, strafe: Math.sin(w.time * 0.9) > 0 ? 1 : -1, drift: false, dash: false, tether: false, fire: [false, false] };
    if (p.dead) return out;

    // Look at: a cracked part, else a loose gun, else the nearest enemy.
    let goal: Vector3 | null = null, best = Infinity;
    const consider = (pos: Vector3, bias: number) => {
      const s = pos.distanceTo(p.pos) + bias;
      if (s < best) { best = s; goal = pos; }
    };
    for (const e of w.enemies) for (const m of e.modules) consider(m.world, m.cracked && m.kind !== 'core' ? -60 : m.kind === 'plate' ? 30 : 0);
    if (p.slots.includes(null)) for (const b of w.bodies) if (b.weapon && b.pos.distanceTo(p.pos) < 90) consider(b.pos, 10);
    if (t.mode === 'rip') goal = t.module!.world;
    if (!goal) d.copy(p.pos).negate();
    else d.subVectors(goal, w.eye);
    const dist = d.length() || 1;

    const miss = this.sloppy * 0.13;
    const yaw = Math.atan2(-d.x, -d.z) + Math.sin(w.time * 2.1) * miss;
    const pitch = Math.asin(Math.max(-1, Math.min(1, d.y / dist))) + Math.sin(w.time * 1.7 + 2) * miss;
    const wrap = Math.atan2(Math.sin(yaw - p.yaw), Math.cos(yaw - p.yaw)), max = (4.2 - 2 * this.sloppy) * dt;
    out.dYaw = Math.max(-max, Math.min(max, wrap * (0.2 - 0.12 * this.sloppy)));
    out.dPitch = Math.max(-max, Math.min(max, (pitch - p.pitch) * (0.2 - 0.12 * this.sloppy)));

    if (dist < 45) out.forward = -1;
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

    out.drift = Math.sin(w.time * 0.7) > 0.75;
    out.dash = this.sloppy < 0.5 && w.enemies.some((e) => e.railAim > 1.05) && p.dashCd <= 0;

    this.hold += dt;
    for (let i = 0; i < 2; i++) {
      const s = p.slots[i];
      if (!s || !w.assist) continue;
      if (s.kind === 'rail' && s.ammo > 0) out.fire[i] = s.charge < 1;
      else if (s.kind === 'flak' && s.ammo > 0) out.fire[i] = dist < 60;
      else out.fire[i] = this.hold % 1.2 < 0.1;
    }
    return out;
  }
}
