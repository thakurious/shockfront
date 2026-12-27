import type { RunSummary } from '../../recorder';
import { allKills, dayName, type Records } from '../../records';
import { reducedMotion } from '../../settings';
import type { HurtCause } from '../../sim/types';
import { menu } from '../components';
import { clock, h, int } from '../dom';
import { recorderStrip } from '../recorderStrip';
import type { Screen, UiSound } from '../shell';

const CAUSE: Record<HurtCause, string> = {
  flak: 'Raider flak took your last hull section.', rail: 'A Hulk railgun took your last hull section.', mine: 'A grav mine took your last hull section.',
  front: 'The front caught you.', ram: 'A Hulk rammed you.', rock: 'You hit a rock with no shield left.',
};

export interface Result { run: RunSummary; before: Records; daily: string | null; died: boolean }

export function resultsScreen(get: () => Result, again: () => void, title: () => void, sound: (s: UiSound) => void): Screen {
  const head = h('h2', {}), cause = h('p', { class: 'cause' }), score = h('div', { class: 'final-score' }), compare = h('p', { class: 'compare' }), stats = h('dl', { class: 'run-stats' }), strip = h('div', {});
  const list = menu([{ label: 'Fly again', run: again, big: true, first: true }, { label: 'Main menu', run: title, sound: 'back' }]);
  const el = h('section', { class: 'results', 'aria-label': 'Run results' },
    h('div', { class: 'results-main' }, h('div', {}, head, cause), h('div', { class: 'score-block' }, score, compare), list.el), stats, strip);
  let raf = 0;
  const count = (to: number) => {
    cancelAnimationFrame(raf);
    if (reducedMotion() || to < 1) { score.textContent = int(to); return; }
    const t0 = performance.now() + 350, span = 1100;
    let tick = 0;
    const go = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / span)), v = to * (1 - (1 - k) ** 3);
      score.textContent = int(v);
      if (k > 0 && k < 1 && now - tick > 60) { tick = now; sound('tally'); }
      if (k < 1) raf = requestAnimationFrame(go);
    };
    score.textContent = '0';
    raf = requestAnimationFrame(go);
  };
  return {
    el,
    open: () => {
      const { run: r, before, daily, died } = get(), old = daily ? (before.daily.date === daily ? before.daily.score : 0) : before.best.score, top = r.score > old && r.score > 0;
      head.textContent = top ? (daily ? 'Daily best' : 'New best') : died ? 'Burnt out' : 'Run ended';
      cause.textContent = `${daily ? `Daily battlefield, ${dayName(daily)}. ` : ''}${died && r.cause ? CAUSE[r.cause] : ''}`;
      compare.textContent = top ? (old ? `${int(r.score - old)} over your old ${daily ? 'daily ' : ''}best` : 'Your first score to beat') : r.score === old ? '' : `${int(old - r.score)} short of your ${daily ? 'daily ' : ''}best`;
      const line = (name: string, value: string, better?: boolean) => h('div', { class: better ? 'record' : undefined }, h('dt', {}, name), h('dd', {}, value, better ? h('small', {}, 'best yet') : null));
      const kills = allKills(r.kills), known = before.runs > 0, dist = r.distance >= 1000 ? `${(r.distance / 1000).toFixed(1)} km` : `${int(r.distance)} m`;
      stats.replaceChildren(
        line('Sector reached', String(r.sector), known && r.sector > before.best.sector),
        line('Time survived', clock(r.time), known && r.time > before.best.time),
        line('Highest multiplier', `×${r.maxMult}`, known && r.maxMult > before.best.mult),
        line('Distance flown', dist),
        line('Time spent close to the front', clock(r.riskTime)),
        line('Enemies destroyed', String(kills)),
        line('Killed with thrown parts', String(r.thrownKills)),
        line('Killed by their own side', String(r.friendlyFire)),
        line('Parts ripped off', String(r.totalParts)),
      );
      strip.replaceChildren(recorderStrip(r, !reducedMotion()));
      list.refresh();
      count(r.score);
    },
    close: () => cancelAnimationFrame(raf),
  };
}
