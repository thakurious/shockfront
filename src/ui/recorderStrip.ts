import type { Mark, RunSummary } from '../recorder';
import { clock, fromMarkup, h } from './dom';
import { iconMarkup } from './icons';

const H = 64;

/** The run drawn as a flight-recorder trace: shield over time, with what happened marked on it. */
export function recorderStrip(run: RunSummary, playback: boolean): HTMLElement {
  const end = Math.max(run.time, 1), x = (t: number) => (Math.min(t, end) / end) * 100;
  const pts = run.shield.map(([t, s]) => `${x(t).toFixed(2)},${(H - s * H).toFixed(1)}`).join(' ');
  const trace = pts
    ? `<polygon points="0,${H} ${pts} ${x(run.shield.at(-1)![0]).toFixed(2)},${H}" class="rec-fill"/><polyline points="${pts}" class="rec-line" vector-effect="non-scaling-stroke"/>`
    : '';
  const at = (m: Mark, cls: string, ...kids: (Node | string)[]) => {
    const el = h('span', { class: `rec-mark ${cls}`, style: `left:${x(m.t).toFixed(2)}%;--delay:${playback ? Math.round(x(m.t) * 11 + 300) : 0}ms` }, kids);
    return el;
  };
  const of = (k: Mark['kind']) => run.marks.filter((m) => m.kind === k);
  // Sector numbers and part icons thin out when a long run would stack them on top of each other.
  const spaced = (marks: Mark[], gap: number) => { let last = -99; return marks.filter((m) => x(m.t) - last >= gap && ((last = x(m.t)), true)); };
  const open = run.marks.some((m) => m.kind === 'region'), first = open ? 'region' : 'sector';
  const plot = h('div', { class: 'rec-plot' },
    fromMarkup<SVGElement>(`<svg viewBox="0 0 100 ${H}" preserveAspectRatio="none" aria-hidden="true">${trace}</svg>`) as unknown as HTMLElement,
    of(first).map((m) => at(m, 'rec-wave')),
    of('kill').map((m) => at(m, `rec-kill${m.enemy === 'hulk' || m.enemy === 'capital' ? ' rec-kill-big' : ''}`)),
    of('hull').map((m) => at(m, 'rec-hull')),
  );
  return h('figure', { class: `recorder${playback ? ' playback' : ''}` },
    h('div', { class: 'rec-lane rec-waves' }, h('span', { class: 'rec-name' }, open ? 'Region' : 'Sector'), h('div', { class: 'rec-track' }, spaced(of(first), open ? 13 : 3.2).map((m) => at(m, open ? 'rec-num rec-region' : 'rec-num', open ? m.name! : String(m.n))))),
    h('div', { class: 'rec-lane' }, h('span', { class: 'rec-name' }, 'Shield'), plot),
    h('div', { class: 'rec-lane rec-parts' }, h('span', { class: 'rec-name' }, 'Parts'),
      h('div', { class: 'rec-track' }, spaced(of('part'), 1.9).map((m) => { const el = at(m, `rec-part part-${m.part}`); el.innerHTML = iconMarkup(m.part!); return el; }))),
    h('div', { class: 'rec-lane rec-time' }, h('span', { class: 'rec-name' }), h('div', { class: 'rec-track' }, h('span', {}, '0:00'), h('span', {}, clock(run.time)))),
    h('figcaption', { class: 'rec-key' }, h('span', { class: 'key-kill' }, 'Kill'), h('span', { class: 'key-hull' }, 'Hull section lost')),
  );
}
