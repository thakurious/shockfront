import { dayName, FLEET, readRecords } from '../../records';
import { clock, h, int } from '../dom';
import { iconMarkup, PART_NAMES, SHIP_NAMES, type IconName } from '../icons';
import type { Screen } from '../shell';

const count = (icon: IconName, cls: string, n: number, name: string) => h('li', {}, h('span', { class: cls, html: iconMarkup(icon) }), h('b', {}, int(n)), h('span', {}, name));

export function recordsScreen(back: () => void): Screen {
  const body = h('div', { class: 'sheet-body records' });
  const paint = () => {
    const r = readRecords();
    if (!r.runs) {
      body.replaceChildren(h('p', { class: 'empty' }, r.best.score ? `Your best score is ${int(r.best.score)}. Finish a run and it will be logged here.` : 'No runs logged yet. Finish one and it will be here.'));
      return;
    }
    const best = (name: string, value: string) => h('div', {}, h('dt', {}, name), h('dd', {}, value));
    const hours = r.time >= 3600 ? `${Math.floor(r.time / 3600)} h ${Math.floor((r.time % 3600) / 60)} min` : `${Math.floor(r.time / 60)} min`;
    body.replaceChildren(
      h('dl', { class: 'bests' }, best('Best score', int(r.best.score)), best('Furthest sector', String(r.best.sector)), best('Longest run', clock(r.best.time)), best('Highest multiplier', `×${r.best.mult}`)),
      h('div', { class: 'record-columns' },
        h('div', {}, h('h3', {}, `${int(r.runs)} ${r.runs === 1 ? 'run' : 'runs'}, ${hours} in flight`),
          h('ul', { class: 'counts' },
            FLEET.filter((k) => r.kills[k] || k === 'raider' || k === 'hulk').map((k) => count(k, 'part-threat', r.kills[k], `${SHIP_NAMES[k][r.kills[k] === 1 ? 0 : 1]} destroyed`)),
            (['flak', 'rail', 'mine', 'plate'] as const).map((k) => count(k, `part-${k}`, r.parts[k], `${PART_NAMES[k]}${r.parts[k] === 1 ? '' : 's'} taken`)))),
        h('div', {}, h('h3', {}, 'Recent runs'),
          h('table', {},
            h('thead', {}, h('tr', {}, ['When', 'Score', 'Sector', 'Time', 'Kills', 'Parts'].map((t) => h('th', { scope: 'col' }, t)))),
            h('tbody', {}, r.recent.map((x) => h('tr', { class: x.score > 0 && x.score === r.best.score ? 'top' : undefined },
              h('td', {}, x.daily ? `Daily, ${dayName(x.daily)}` : new Date(x.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })),
              h('td', {}, int(x.score)), h('td', {}, x.sector ? String(x.sector) : ''), h('td', {}, clock(x.time)), h('td', {}, String(x.kills)), h('td', {}, String(x.parts)))))))),
    );
  };
  const el = h('section', { class: 'sheet', 'aria-label': 'Records' },
    h('header', { class: 'sheet-head' }, h('h2', {}, 'Records')), body,
    h('footer', { class: 'sheet-foot' }, h('button', { type: 'button', class: 'action', 'data-nav': true, 'data-first': true, 'data-sound': 'back', onclick: back }, 'Back')));
  return { el, open: paint, back };
}
