import type { SimEvent } from './sim/types';
import type { World } from './sim/world';

type Key = 'crack' | 'rip' | 'pull' | 'use' | 'throw' | 'drift';
const TEXT: Record<Key, string> = {
  crack: 'Keep the crosshair on its gun to crack it',
  rip: 'Hold <kbd>E</kbd> to tether the glowing part',
  pull: 'Keep holding, and fly away with <kbd>S</kbd> to tear it off',
  use: 'It\'s yours now. Fire with <kbd>left click</kbd>',
  throw: 'Burnt out. <kbd>Click</kbd> to throw it as a bomb',
  drift: 'Hold <kbd>Shift</kbd> to drift, turn, then let go to launch',
};

/** Teaches each step the first couple of times it comes up, then gets out of the way for good. */
export class Hints {
  private done: Partial<Record<Key, number>> = JSON.parse(localStorage.getItem('shockfront.hints') ?? '{}');
  private shown: Key | null = null;
  constructor(private readonly el: HTMLElement) {}

  private learn(k: Key) {
    this.done[k] = (this.done[k] ?? 0) + 1;
    localStorage.setItem('shockfront.hints', JSON.stringify(this.done));
  }

  handle(e: SimEvent) {
    if (e.t === 'crack') this.learn('crack');
    if (e.t === 'rip') { this.learn('rip'); this.learn('pull'); }
    if (e.t === 'flak' || e.t === 'rail') { if (!e.owner) this.learn('use'); }
    if (e.t === 'throw' && e.bomb) this.learn('throw');
    if (e.t === 'driftKick') this.learn('drift');
  }

  update(w: World | null) {
    let k: Key | null = null;
    if (w && !w.player.dead) {
      const has = (n: Key) => (this.done[n] ?? 0) < 2;
      const slots = w.player.slots;
      if (w.tether.mode === 'rip' && has('pull')) k = 'pull';
      else if (slots.some((s) => s && s.ammo <= 0) && has('throw')) k = 'throw';
      else if (slots.some((s) => s && s.ammo > 0) && has('use')) k = 'use';
      else if (w.enemies.some((e) => e.modules.some((m) => m.cracked)) && has('rip')) k = 'rip';
      else if (w.enemies.length && has('crack')) k = 'crack';
      else if (!w.enemies.length && w.wave > 0 && has('drift')) k = 'drift';
    }
    if (k === this.shown) return;
    this.shown = k;
    if (k) this.el.innerHTML = TEXT[k];
    this.el.style.opacity = k ? '1' : '0';
  }
}
