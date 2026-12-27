import type { RunSummary } from '../../recorder';
import { SECTORS, type SectorKind } from '../../sim/sectors';
import { menu } from '../components';
import { clock, h, int } from '../dom';
import { recorderStrip } from '../recorderStrip';
import type { Screen } from '../shell';

export interface PauseActions { resume: () => Promise<boolean>; restart: () => void; settings: () => void; manual: () => void; end: () => void }

export function pauseScreen(run: () => RunSummary, ahead: () => SectorKind[], go: PauseActions): Screen {
  const note = h('p', { class: 'pause-note', role: 'status' }), status = h('p', { class: 'pause-status' }), strip = h('div', {}), jumps = h('div', { class: 'jumps' });
  // Browsers refuse to recapture the mouse for about a second after Esc. Say so instead of ignoring the click.
  const resume = async () => { note.textContent = ''; if (!(await go.resume())) note.textContent = 'Your browser is still releasing the mouse. Try again in a second.'; };
  const list = menu([
    { label: 'Resume', run: () => void resume(), big: true, first: true },
    { label: 'Settings', run: go.settings },
    { label: 'Flight manual', run: go.manual },
    { label: 'Restart', run: go.restart, detail: () => 'Ends this run and starts another' },
    { label: 'End run', run: go.end, detail: () => 'Go to the results' },
  ]);
  const el = h('section', { class: 'pause', 'aria-label': 'Paused' }, h('div', { class: 'pause-main' }, h('h2', {}, 'Paused'), status, list.el, note), h('div', { class: 'pause-foot' }, h('h3', {}, 'Rings ahead, left to right'), jumps, strip));
  return {
    el,
    open: () => {
      const r = run();
      note.textContent = '';
      status.textContent = `Sector ${Math.max(1, r.sector)}, ${SECTORS[r.place].name.toLowerCase()}. ${int(r.score)} points, ${clock(r.time)} in flight`;
      jumps.replaceChildren(...ahead().map((k) => h('div', {}, h('b', {}, SECTORS[k].name), h('p', {}, SECTORS[k].gain), h('p', { class: 'jump-risk' }, SECTORS[k].risk))));
      strip.replaceChildren(r.time > 5 ? recorderStrip(r, false) : '');
      list.refresh();
    },
  };
}
