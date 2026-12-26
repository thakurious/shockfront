import type { Input } from './sim/types';

/** Keyboard and mouse, turned into the plain input record the simulation reads. */
export class Controls {
  private keys = new Set<string>();
  private buttons = new Set<number>();
  private dx = 0;
  private dy = 0;
  sensitivity = 1;
  /** Presses shorter than a frame still count. */
  private tapped = new Set<string>();

  constructor(private readonly el: HTMLElement, private readonly onUnlock: () => void) {
    addEventListener('keydown', (e) => {
      if (!this.locked) return;
      if (['Space', 'Tab', 'KeyE', 'KeyS', 'KeyD'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.tapped.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('mousedown', (e) => { if (this.locked) { this.buttons.add(e.button); this.tapped.add(`m${e.button}`); } });
    addEventListener('mouseup', (e) => this.buttons.delete(e.button));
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

  clear() { this.keys.clear(); this.buttons.clear(); this.tapped.clear(); this.dx = this.dy = 0; }

  read(): Input {
    const k = (c: string) => (this.keys.has(c) || this.tapped.has(c) ? 1 : 0);
    const s = 0.0019 * this.sensitivity;
    const out: Input = {
      dYaw: -this.dx * s, dPitch: -this.dy * s,
      forward: Math.sign(k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown')),
      strafe: Math.sign(k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft')),
      drift: !!(k('ShiftLeft') || k('ShiftRight')), dash: !!k('Space'), tether: !!k('KeyE'),
      fire: [this.buttons.has(0) || this.tapped.has('m0'), this.buttons.has(2) || this.tapped.has('m2')],
    };
    this.dx = this.dy = 0;
    this.tapped.clear();
    return out;
  }
}
