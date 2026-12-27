import { Vector3 } from 'three';
import { Bot } from './bot';
import type { OpenWorld } from './openWorld';
import type { Site } from './space';
import type { Input } from './types';

const d = new Vector3(), at = new Vector3();

/** Flies open space: fights where there's a fight, takes what's lying about, then burns on to the next place. */
export class OpenBot {
  private readonly fighter: Bot;
  private readonly done = new Set<string>();
  private goal: Site | null = null;
  private stay = 0;
  private pressed = false;

  constructor(private readonly sloppy = 0) { this.fighter = new Bot(sloppy); }

  think(w: OpenWorld, dt: number): Input {
    const p = w.player, chased = w.gap < 2600 + 2400 * (1 - this.sloppy), out = this.fighter.think(w, dt);
    if (w.place && w.travel === 'off') { if ((this.stay += dt) > 45) this.done.add(w.place.id); } else this.stay = 0;
    const busy = w.enemies.some((e) => e.pos.distanceTo(p.pos) < (e.hull ? 1600 : 600)) || (!!w.place && !this.done.has(w.place.id));
    // Someone turned up while the burn was lighting: stay for them.
    if (busy && !chased && w.travel === 'spool') return this.press(out, true);
    if (busy && !chased && w.travel === 'off') {
      // Turns best at half speed, so ease off while the target is off to the side.
      if (out.forward > 0) out.throttle = Math.hypot(w.helm.stick.x, w.helm.stick.y) > 0.8 ? 0.5 : 0.95;
      return this.press(out, false);
    }

    w.abs(p.pos, at);
    if (!this.goal || this.goal.gone || this.done.has(this.goal.id) || this.goal === w.place) {
      // The best next stop is close and further from the star.
      let best = Infinity;
      this.goal = null;
      for (const s of w.sites) {
        if (s.gone || s === w.place || this.done.has(s.id)) continue;
        const cost = s.pos.distanceTo(at) - 1.5 * (w.gapAt(s.pos) - w.gap);
        if (cost < best) { best = cost; this.goal = s; }
      }
    }
    if (this.goal && !chased) d.subVectors(this.goal.pos, at); else w.away(p.pos, d);
    // Round whatever stands in the way, rather than into it.
    const room = w.room();
    if (room < 500 && w.travel === 'off') {
      const rock = w.asteroids.reduce<{ pos: Vector3; r: number } | null>((b, a) => { const r = a.pos.distanceTo(p.pos) - a.radius; return !b || r < b.r ? { pos: a.pos, r } : b; }, null);
      if (rock) d.normalize().addScaledVector(at.subVectors(p.pos, rock.pos).normalize(), 1.6 * Math.max(0, 1 - rock.r / 400));
    }
    d.normalize();
    const steer: Input = { dYaw: 0, dPitch: 0, forward: 1, strafe: 0, drift: false, dash: false, tether: false, fire: [false, false, false, false] };
    w.steerTo(steer, d, 0, 0, 2.6 * dt, 0.1);
    const lined = w.fwd.dot(d) > 0.985;
    return this.press(steer, w.travel === 'off' && lined && room > 560);
  }

  /** The burn is a press, not a hold. */
  private press(i: Input, want: boolean): Input {
    i.travel = this.pressed = want && !this.pressed;
    return i;
  }
}
