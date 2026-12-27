import { settings } from './settings';
import { keycap } from './ui/components';
import type { SimEvent } from './sim/types';
import { isHot } from './sim/weapons';
import type { World } from './sim/world';

const FIRE = ['fire1', 'fire2', 'fire3', 'fire4'] as const;

type Key = 'crack' | 'rip' | 'pull' | 'use' | 'throw' | 'drift' | 'jump' | 'risk' | 'hot';
/** `slot` is the mount the hint is about. */
const TEXT: Record<Key, (slot: number) => (string | Node)[]> = {
  crack: () => ['Hold the crosshair on its gun to crack it'],
  rip: () => ['Hold ', keycap(settings.keys.tether), ' to tether the glowing part'],
  pull: () => ['Keep holding, and back away with ', keycap(settings.keys.back), ' to tear it off'],
  use: (i) => ['Yours now. Fire it with ', keycap(settings.keys[FIRE[i]])],
  throw: (i) => ['Burnt out. Press ', keycap(settings.keys[FIRE[i]]), ' to throw it as a bomb'],
  jump: () => ['Pick a ring and fly through it to jump'],
  risk: () => ['This close to the front, everything scores more and your guns run hot'],
  hot: () => ['That gun is hot: harder hits, but each shot wears it twice'],
  drift: () => ['Hold ', keycap(settings.keys.drift), ' to drift, turn, then let go to launch'],
};

/** Teaches each step the first couple of times it comes up, then gets out of the way for good. */
export class Hints {
  private done: Partial<Record<Key, number>> = JSON.parse(localStorage.getItem('shockfront.hints') ?? '{}');
  private shown: string | null = null;
  private seen = 0; // seconds the current explanation has been up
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
    if (e.t === 'jump') this.learn('jump');
  }

  update(w: World | null, dt = 0) {
    let k: Key | null = null, slot = 0;
    if (w && settings.hints && !w.player.dead) {
      const has = (n: Key) => (this.done[n] ?? 0) < 2;
      const slots = w.player.slots;
      if (w.tether.mode === 'rip' && has('pull')) k = 'pull';
      else if (w.drive >= 1 && has('jump')) k = 'jump';
      else if ((slot = slots.findIndex((s) => s && s.ammo <= 0)) >= 0 && has('throw')) k = 'throw';
      else if ((slot = slots.findIndex((s) => s && s.ammo > 0)) >= 0 && has('use')) k = 'use';
      else if (w.risk > 1 && has('risk')) k = 'risk';
      else if (slots.some((s) => s && s.ammo > 0 && isHot(s)) && has('hot')) k = 'hot';
      else if (w.enemies.some((e) => e.modules.some((m) => m.cracked)) && has('rip')) k = 'rip';
      else if (w.enemies.length && has('crack')) k = 'crack';
      else if (!w.enemies.length && w.group > 0 && has('drift')) k = 'drift';
    }
    // These two explain rather than ask for something, so reading them is enough.
    if ((k === 'risk' || k === 'hot') && (this.seen += dt) > 5) { this.learn(k); this.seen = 0; }
    const id = k && `${k}${slot}`;
    if (id === this.shown) return;
    this.shown = id;
    if (k) this.el.replaceChildren(...TEXT[k](Math.max(0, slot)));
    this.el.classList.toggle('on', k !== null);
  }
}
