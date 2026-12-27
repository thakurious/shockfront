import { bind, change, keyName, settings, type Action, type Settings, ACTION_NAMES } from '../settings';
import { fromMarkup, h } from './dom';
import { iconMarkup } from './icons';

export interface MenuItem { label: string; run: () => void; detail?: () => string; big?: boolean; first?: boolean; sound?: string }

/** A list of actions. One curved marker, a slice of the front, travels to whichever is selected. */
export function menu(items: MenuItem[]): { el: HTMLElement; refresh: () => void } {
  const marker = fromMarkup<SVGElement>('<svg class="menu-marker" viewBox="0 0 8 40" preserveAspectRatio="none" aria-hidden="true"><path d="M1 0Q9 20 1 40" fill="none" stroke="currentColor" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>');
  const rows = items.map((it) => {
    const detail = h('span', { class: 'menu-detail' });
    const btn = h('button', { class: `menu-item${it.big ? ' menu-item-big' : ''}`, 'data-nav': true, 'data-first': it.first, 'data-sound': it.sound, type: 'button', onclick: it.run }, h('span', { class: 'menu-label' }, it.label), detail);
    return { it, btn, detail };
  });
  const el = h('nav', { class: 'menu' }, marker as unknown as HTMLElement, rows.map((r) => r.btn));
  const place = (b: HTMLElement) => {
    marker.style.transform = `translateY(${b.offsetTop}px)`;
    marker.style.height = `${b.offsetHeight}px`;
    for (const r of rows) r.btn.classList.toggle('on', r.btn === b);
  };
  el.addEventListener('focusin', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('.menu-item'); if (b) place(b); });
  new ResizeObserver(() => { const on = rows.find((r) => r.btn.classList.contains('on')); if (on) place(on.btn); }).observe(el);
  return { el, refresh: () => { for (const r of rows) r.detail.textContent = r.it.detail?.() ?? ''; } };
}

export const keycap = (code: string) =>
  h('kbd', { class: 'keycap', html: code === 'Mouse0' ? `${iconMarkup('mouseLeft')}Left` : code === 'Mouse2' ? `${iconMarkup('mouseRight')}Right` : code === 'Mouse' ? `${iconMarkup('mouse')}Mouse` : keyName(code) });

/** A label and a control on one line. */
export const row = (label: string, control: HTMLElement, note?: string) =>
  h('div', { class: 'row' }, h('div', { class: 'row-label' }, label, note ? h('small', {}, note) : null), control);

type NumberKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];
type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

export function slider(label: string, key: NumberKey, min: number, max: number, step: number, show: (v: number) => string, note?: string) {
  const out = h('output', { class: 'slider-value' });
  const input = h('input', { type: 'range', min, max, step, 'data-nav': true, 'aria-label': label });
  const paint = () => { out.textContent = show(settings[key]); input.style.setProperty('--at', String((settings[key] - min) / (max - min))); };
  input.addEventListener('input', () => { change({ [key]: input.valueAsNumber }); paint(); });
  return { el: row(label, h('div', { class: 'slider' }, input, out), note), refresh: () => { input.value = String(settings[key]); paint(); } };
}

/** Pick one of a few. Left and right arrows step through; clicking an option picks it. */
export function choice<K extends keyof Settings>(label: string, key: K, options: readonly [Settings[K], string][], note?: string) {
  const buttons = options.map(([v, name]) => h('button', { type: 'button', role: 'radio', tabindex: -1, 'data-sound': 'adjust', onclick: () => set(v) }, name));
  const el = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': label, tabindex: 0, 'data-nav': true }, buttons);
  const paint = () => options.forEach(([v], i) => buttons[i].setAttribute('aria-checked', String(settings[key] === v)));
  const set = (v: Settings[K]) => { change({ [key]: v } as Partial<Settings>); paint(); };
  el.addEventListener('keydown', (e) => {
    const d = e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0, i = options.findIndex(([v]) => settings[key] === v), to = options[i + d];
    if (!d) return;
    e.preventDefault();
    if (to) buttons[i + d].click();
  });
  return { el: row(label, el, note), refresh: paint };
}
export const toggle = (label: string, key: BoolKey, note?: string) => choice(label, key, [[false, 'Off'], [true, 'On']], note);

/** Shows the key for an action and, once clicked, takes the next key or mouse button pressed. */
export function bindingRow(action: Action, changed: (swapped: Action | null) => void, name = ACTION_NAMES[action]) {
  const btn = h('button', { type: 'button', class: 'binding', 'data-nav': true });
  const paint = () => { btn.replaceChildren(keycap(settings.keys[action])); };
  const listen = () => {
    btn.dataset.listening = '1';
    btn.replaceChildren('Press a key. Esc cancels');
    const stop = new AbortController(), opts = { capture: true, signal: stop.signal } as const;
    const take = (e: Event, code: string | null) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      stop.abort();
      delete btn.dataset.listening;
      const swapped = code ? bind(action, code) : null;
      paint();
      if (code) changed(swapped);
    };
    addEventListener('keydown', (e) => take(e, e.code === 'Escape' || e.code === 'Backquote' ? null : e.code), opts);
    addEventListener('mousedown', (e) => {
      take(e, `Mouse${e.button}`);
      // The click that follows a left press would otherwise start listening again.
      if (e.button !== 0) return;
      const eat = (c: Event) => { c.preventDefault(); c.stopImmediatePropagation(); };
      addEventListener('click', eat, { capture: true, once: true });
      window.setTimeout(() => removeEventListener('click', eat, true), 400);
    }, opts);
    addEventListener('blur', (e) => take(e, null), opts);
  };
  btn.addEventListener('click', listen);
  return { el: row(name, btn), refresh: paint };
}
