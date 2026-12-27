import { settings, type Action } from './settings';
import type { Input } from './sim/types';

/** These always work too, unless the player has given them another job. */
const ALSO: Partial<Record<Action, string>> = { forward: 'ArrowUp', back: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', drift: 'ShiftRight' };

/** Keyboard and mouse, turned into the plain input record the simulation reads. */
export class Controls {
  private keys = new Set<string>();
  private dx = 0;
  private dy = 0;
  /** Presses shorter than a frame still count. */
  private tapped = new Set<string>();

  constructor(private readonly el: HTMLElement, private readonly onUnlock: () => void) {
    addEventListener('keydown', (e) => {
      if (!this.locked) return;
      if (e.code === 'Tab' || e.code === 'Space' || Object.values(settings.keys).includes(e.code)) e.preventDefault();
      if (!e.repeat) this.tapped.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('mousedown', (e) => { if (this.locked) { this.keys.add(`Mouse${e.button}`); this.tapped.add(`Mouse${e.button}`); } });
    addEventListener('mouseup', (e) => this.keys.delete(`Mouse${e.button}`));
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // Some browsers report one huge jump when the pointer is first captured.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('blur', () => this.clear());
    document.addEventListener('pointerlockchange', () => { this.clear(); if (!this.locked) this.onUnlock(); });
  }

  get locked() { return document.pointerLockElement === this.el; }

  async lock(): Promise<boolean> {
    try {
      // Raw mouse movement where it's supported; desktop pointer acceleration makes aiming inconsistent.
      await this.el.requestPointerLock({ unadjustedMovement: true });
    } catch {
      try { await this.el.requestPointerLock(); } catch { return false; }
    }
    return true;
  }
  unlock() { if (this.locked) document.exitPointerLock(); }

  clear() { this.keys.clear(); this.tapped.clear(); this.dx = this.dy = 0; }

  /** Whether an action's key is down right now. */
  held(a: Action) { return this.keys.has(settings.keys[a]); }

  read(): Input {
    const down = (c: string | undefined) => !!c && (this.keys.has(c) || this.tapped.has(c));
    const on = (a: Action) => {
      const spare = ALSO[a];
      return down(settings.keys[a]) || (down(spare) && !Object.values(settings.keys).includes(spare!));
    };
    const s = 0.0019 * settings.sensitivity;
    const out: Input = {
      dYaw: -this.dx * s, dPitch: -this.dy * s * (settings.invertY ? -1 : 1),
      forward: Number(on('forward')) - Number(on('back')),
      strafe: Number(on('right')) - Number(on('left')),
      drift: on('drift'), dash: on('dash'), tether: on('tether'), fire: [on('fire1'), on('fire2'), on('fire3'), on('fire4')],
      roll: Number(on('rollRight')) - Number(on('rollLeft')), rise: Number(on('rise')) - Number(on('sink')), travel: on('travel'),
    };
    this.dx = this.dy = 0;
    this.tapped.clear();
    return out;
  }
}
