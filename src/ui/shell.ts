import { reducedMotion } from '../settings';
import { h } from './dom';

export type UiSound = 'move' | 'select' | 'back' | 'front' | 'adjust' | 'tally';

export interface Screen {
  el: HTMLElement;
  /** Refresh contents. Called every time the screen is about to appear. */
  open?: () => void;
  close?: () => void;
  /** What Esc does here. Screens without it ignore Esc. */
  back?: () => void;
}

/**
 * Owns which menu is showing, the sweep between menus, keyboard focus and Esc.
 * Knows nothing about the game.
 */
export class Shell {
  current: string | null = null;
  private readonly screens = new Map<string, Screen>();
  private readonly edge = h('div', { class: 'front-edge', 'aria-hidden': 'true' });
  private run = 0;

  constructor(readonly root: HTMLElement, private readonly sound: (s: UiSound) => void) {
    root.append(this.edge);
    root.addEventListener('keydown', (e) => this.key(e));
    // The key handler needs focus somewhere inside; clicking empty space would drop it.
    root.addEventListener('mousedown', (e) => { if (!(e.target as HTMLElement).closest('button, input')) e.preventDefault(); });
    // One highlight for mouse and keyboard: pointing at something focuses it.
    root.addEventListener('mouseover', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-nav]');
      if (el && el !== document.activeElement && !(document.activeElement as HTMLElement | null)?.dataset.listening) el.focus({ preventScroll: true });
    });
    root.addEventListener('focusin', (e) => { if ((e.target as HTMLElement).matches('[data-nav]') && performance.now() > this.quietUntil) this.sound('move'); });
    root.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('button'); if (b) this.sound(b.dataset.sound as UiSound ?? 'select'); });
  }
  private quietUntil = 0;

  add(name: string, screen: Screen) {
    screen.el.classList.add('screen');
    screen.el.hidden = true;
    this.screens.set(name, screen);
    this.root.insertBefore(screen.el, this.edge);
  }

  /** Change screens; null clears them all. The front sweeps across and the new screen is what it leaves behind. */
  show(name: string | null, o: { sweep?: boolean } = {}) {
    if (name === this.current) return;
    const old = this.current ? this.screens.get(this.current)! : null, next = name ? this.screens.get(name)! : null;
    this.current = name;
    old?.close?.();
    next?.open?.();
    const run = ++this.run, sweep = o.sweep !== false && !reducedMotion();
    for (const s of this.screens.values()) { s.el.classList.remove('arriving', 'leaving', 'fading'); if (s !== old && s !== next) s.el.hidden = true; }
    this.edge.classList.remove('crossing');
    if (next) {
      next.el.hidden = false;
      next.el.inert = false;
      this.quietUntil = performance.now() + 60;
      (next.el.querySelector<HTMLElement>('[data-first]') ?? next.el.querySelector<HTMLElement>('[data-nav]'))?.focus({ preventScroll: true });
    }
    if (old) old.el.inert = true;
    const done = () => { if (run !== this.run) return; if (old) old.el.hidden = true; for (const s of [old, next]) s?.el.classList.remove('arriving', 'leaving', 'fading'); this.edge.classList.remove('crossing'); };
    if (!sweep) { next?.el.classList.add('fading'); if (old) old.el.hidden = true; window.setTimeout(done, 220); return; }
    void this.root.offsetWidth; // restart the animations
    old?.el.classList.add('leaving');
    next?.el.classList.add('arriving');
    this.edge.classList.add('crossing');
    this.sound('front');
    window.setTimeout(done, 720);
  }

  /** Esc from anywhere, including when the page itself has focus. */
  back(): boolean {
    const s = this.current ? this.screens.get(this.current)! : null;
    if (!s?.back) return false;
    this.sound('back');
    s.back();
    return true;
  }

  private key(e: KeyboardEvent) {
    const at = document.activeElement as HTMLElement | null;
    if (!this.current || at?.dataset.listening) return;
    if (e.code === 'Escape') { if (this.back()) e.preventDefault(); return; }
    const step = e.code === 'ArrowDown' ? 1 : e.code === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const items = [...this.screens.get(this.current)!.el.querySelectorAll<HTMLElement>('[data-nav]')].filter((x) => x.offsetParent !== null);
    if (!items.length) return;
    const i = at ? items.indexOf(at) : -1;
    items[(i + step + items.length) % items.length].focus();
  }
}
