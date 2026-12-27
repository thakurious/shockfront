import { allKills, dayName, FLEET, today } from '../records';
import { reducedMotion, settings } from '../settings';
import type { SavedRun } from '../sim/openWorld';
import type { HurtCause } from '../sim/types';
import { keycap, menu, type MenuItem } from '../ui/components';
import { clock, h, int } from '../ui/dom';
import { iconMarkup, PART_NAMES, SHIP_NAMES, type IconName } from '../ui/icons';
import { recorderStrip } from '../ui/recorderStrip';
import type { Screen, UiSound } from '../ui/shell';
import { wordmark } from '../ui/screens/title';
import { logbook, type Logbook, type Voyage } from './log';

const sections = (n: number) => `${n} hull ${n === 1 ? 'section' : 'sections'}`;
const length = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min`);
const km = (m: number) => (m >= 1e6 ? `${(m / 1e6).toFixed(1)} thousand km` : m >= 1000 ? `${int(m / 1000)} km` : `${int(m)} m`);

/** An action you can't take back: the first press asks, and looking elsewhere takes it as a no. */
function sure(label: string, ask: string, needed: () => boolean, run: () => void, detail?: () => string): MenuItem & { settle: (el: HTMLElement) => void } {
  let asked = false, text: HTMLElement | null = null;
  const say = () => { if (text) text.textContent = asked ? ask : label; };
  return {
    label, detail,
    run: () => { if (needed() && !asked) { asked = true; say(); return; } asked = false; say(); run(); },
    settle: (el) => { text = [...el.querySelectorAll<HTMLElement>('.menu-label')].find((x) => x.textContent === label) ?? null; text?.closest('button')?.addEventListener('blur', () => { asked = false; say(); }); },
  };
}

export interface TitleActions { resume: () => void; launch: () => void; daily: () => void; manual: () => void; settings: () => void; records: () => void }

export function titleScreen(left: () => SavedRun | null, go: TitleActions): Screen {
  const best = () => { const b = logbook().best; return b.score ? `Best ${int(b.score)}` : ''; };
  const fresh = sure('New run', 'Give up the run you left?', () => left() !== null, go.launch, best);
  const day = sure('Today\'s sky', 'Give up the run you left?', () => left() !== null, go.daily, () => { const d = logbook().daily, t = today(); return `${dayName(t)}, the same for everyone${d.date === t ? `. Your best ${int(d.score)}` : ''}`; });
  const rest: MenuItem[] = [{ label: 'Flight manual', run: go.manual }, { label: 'Records', run: go.records }, { label: 'Settings', run: go.settings }];
  const going = menu([{ label: 'Continue', run: go.resume, big: true, first: true, detail: () => { const s = left(); return s ? `${clock(s.time)} in, ${sections(s.hull)}, ${int(s.score)} points` : ''; } }, fresh, day, ...rest]);
  const fresh2: MenuItem = { label: 'Launch', run: go.launch, big: true, first: true, detail: best }, day2: MenuItem = { label: 'Today\'s sky', run: go.daily, detail: day.detail };
  const start = menu([fresh2, day2, ...rest]);
  fresh.settle(going.el); day.settle(going.el);
  const first = going.el.querySelector<HTMLElement>('[data-first]')!;
  const el = h('section', { class: 'title', 'aria-label': 'Main menu' },
    h('header', {}, wordmark() as unknown as HTMLElement, h('p', { class: 'lead' }, 'A star has exploded behind you, and it hasn\'t finished. Tear the guns off whatever hunts you, and keep running.')),
    h('div', {}, going.el, start.el),
    h('p', { class: 'needs-mouse' }, 'Shockfront needs a mouse and keyboard.'),
  );
  return { el, open: () => { const on = left() !== null; going.el.hidden = !on; start.el.hidden = on; first.toggleAttribute('data-first', on); going.refresh(); start.refresh(); } };
}

export interface PauseActions { resume: () => Promise<boolean>; settings: () => void; manual: () => void; leave: () => void; end: () => void }

export function pauseScreen(run: () => Voyage, where: () => string, go: PauseActions): Screen {
  const note = h('p', { class: 'pause-note', role: 'status' }), status = h('p', { class: 'pause-status' }), strip = h('div', {});
  // Browsers refuse to recapture the mouse for about a second after Esc. Say so instead of ignoring the click.
  const resume = async () => { note.textContent = ''; if (!(await go.resume())) note.textContent = 'Your browser is still releasing the mouse. Try again in a second.'; };
  const end = sure('End this run', 'Really end it here?', () => true, go.end, () => 'Go to the results');
  const list = menu([
    { label: 'Resume', run: () => void resume(), big: true, first: true },
    { label: 'Settings', run: go.settings },
    { label: 'Flight manual', run: go.manual },
    { label: 'Main menu', run: go.leave, detail: () => 'Your run is kept, and so is the front' },
    end,
  ]);
  end.settle(list.el);
  const el = h('section', { class: 'pause', 'aria-label': 'Paused' }, h('div', { class: 'pause-main' }, h('h2', {}, 'Paused'), status, list.el, note), strip);
  return {
    el,
    open: () => {
      const r = run();
      note.textContent = '';
      status.textContent = `${where()}. ${int(r.score)} points, ${clock(r.time)} in flight`;
      strip.replaceChildren(r.time > 5 ? recorderStrip(r, false) : '');
      list.refresh();
    },
  };
}

const CAUSE: Record<HurtCause, string> = {
  flak: 'Flak took your last hull section.', rail: 'A railgun took your last hull section.', mine: 'A grav mine took your last hull section.',
  front: 'The front caught you.', ram: 'You were rammed.', rock: 'You hit something solid with no shield left.',
};
export interface Result { run: Voyage; before: Logbook; died: boolean }

export function resultsScreen(get: () => Result, again: () => void, title: () => void, sound: (s: UiSound) => void): Screen {
  const head = h('h2', {}), cause = h('p', { class: 'cause' }), score = h('div', { class: 'final-score' }), compare = h('p', { class: 'compare' }), stats = h('dl', { class: 'run-stats' }), strip = h('div', {});
  const list = menu([{ label: 'Fly again', run: again, big: true, first: true }, { label: 'Main menu', run: title, sound: 'back' }]);
  const el = h('section', { class: 'results', 'aria-label': 'Run results' }, h('div', { class: 'results-main' }, h('div', {}, head, cause), h('div', { class: 'score-block' }, score, compare), list.el), stats, strip);
  let raf = 0;
  const count = (to: number) => {
    cancelAnimationFrame(raf);
    if (reducedMotion() || to < 1) { score.textContent = int(to); return; }
    const t0 = performance.now() + 350;
    let tick = 0;
    const go = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / 1100));
      score.textContent = int(to * (1 - (1 - k) ** 3));
      if (k > 0 && k < 1 && now - tick > 60) { tick = now; sound('tally'); }
      if (k < 1) raf = requestAnimationFrame(go);
    };
    score.textContent = '0';
    raf = requestAnimationFrame(go);
  };
  return {
    el,
    open: () => {
      const { run: r, before, died } = get(), old = r.daily ? (before.daily.date === r.daily ? before.daily.score : 0) : before.best.score, top = r.score > old && r.score > 0, whose = r.daily ? 'best today' : 'best';
      head.textContent = top ? (r.daily ? 'Best today' : 'New best') : died ? 'Burnt out' : 'Run ended';
      cause.textContent = `${r.daily ? `The sky of ${dayName(r.daily)}. ` : ''}${died && r.cause ? CAUSE[r.cause] : ''}`;
      compare.textContent = top ? (old ? `${int(r.score - old)} over your old ${whose}` : 'Your first score to beat') : r.score === old ? '' : `${int(old - r.score)} short of your ${whose}`;
      const line = (name: string, value: string, better?: boolean) => h('div', { class: better ? 'record' : undefined }, h('dt', {}, name), h('dd', {}, value, better ? h('small', {}, 'best yet') : null)), known = before.runs > 0;
      stats.replaceChildren(
        line('Time survived', clock(r.time), known && r.time > before.best.time),
        line('Distance flown', km(r.distance)),
        line('Regions crossed', String(r.regions)),
        line('Places found', String(r.places), known && r.places > before.best.places),
        line('Places cleared', String(r.cleared)),
        line('Time spent close to the front', clock(r.riskTime)),
        line('Enemies destroyed', String(allKills(r.kills))),
        line('Capital ships broken', r.trophies.length ? r.trophies.slice(0, 2).join(', ') + (r.trophies.length > 2 ? ` and ${r.trophies.length - 2} more` : '') : '0'),
        line('Parts ripped off', String(r.totalParts)),
        line('Killed with thrown parts', String(r.thrownKills)),
        line('Killed by their own side', String(r.friendlyFire)),
        line('Highest multiplier', `×${r.maxMult}`, known && r.maxMult > before.best.mult),
      );
      strip.replaceChildren(recorderStrip(r, !reducedMotion()));
      list.refresh();
      count(r.score);
    },
    close: () => cancelAnimationFrame(raf),
  };
}

const foot = (back: () => void) => h('footer', { class: 'sheet-foot' }, h('button', { type: 'button', class: 'action', 'data-nav': true, 'data-first': true, 'data-sound': 'back', onclick: back }, 'Back'));

export function recordsScreen(back: () => void): Screen {
  const body = h('div', { class: 'sheet-body records' }), count = (icon: IconName, cls: string, n: number, name: string) => h('li', {}, h('span', { class: cls, html: iconMarkup(icon) }), h('b', {}, int(n)), h('span', {}, name));
  const paint = () => {
    const r = logbook();
    if (!r.runs) { body.replaceChildren(h('p', { class: 'empty' }, 'No runs logged yet. Finish one and it will be here.')); return; }
    const best = (name: string, value: string) => h('div', {}, h('dt', {}, name), h('dd', {}, value));
    body.replaceChildren(
      h('dl', { class: 'bests' }, best('Best score', int(r.best.score)), best('Longest run', clock(r.best.time)), best('Most places found', String(r.best.places)), best('Highest multiplier', `×${r.best.mult}`)),
      h('div', { class: 'record-columns' },
        h('div', {}, h('h3', {}, `${int(r.runs)} ${r.runs === 1 ? 'run' : 'runs'}, ${length(r.time)} in flight`),
          h('ul', { class: 'counts' },
            FLEET.filter((k) => r.kills[k] || k === 'raider').map((k) => count(k, 'part-threat', r.kills[k], `${SHIP_NAMES[k][r.kills[k] === 1 ? 0 : 1]} destroyed`)),
            (['flak', 'rail', 'mine', 'plate'] as const).map((k) => count(k, `part-${k}`, r.parts[k], `${PART_NAMES[k]}${r.parts[k] === 1 ? '' : 's'} taken`)))),
        h('div', {}, h('h3', {}, 'Recent runs'),
          h('table', {},
            h('thead', {}, h('tr', {}, ['When', 'Score', 'Time', 'Kills', 'Places'].map((t) => h('th', { scope: 'col' }, t)))),
            h('tbody', {}, r.recent.map((x) => h('tr', { class: x.score > 0 && x.score === r.best.score ? 'top' : undefined },
              h('td', {}, x.daily ? `Today's sky, ${dayName(x.daily)}` : new Date(x.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })),
              h('td', {}, int(x.score)), h('td', {}, clock(x.time)), h('td', {}, String(x.kills)), h('td', {}, String(x.places)))))),
          r.trophies.length ? h('p', { class: 'trophies' }, h('b', {}, 'Capital ships broken: '), r.trophies.slice(0, 12).join(', ')) : null)),
    );
  };
  return { el: h('section', { class: 'sheet', 'aria-label': 'Records' }, h('header', { class: 'sheet-head' }, h('h2', {}, 'Records')), body, foot(back)), open: paint, back };
}

/** Each step is drawn with the marks the display uses for it, so the manual teaches the display too. */
const raider = '<path d="M50 40h20v18l38 16v14l-30-6-8 20H50l-8-20-30 6V74l38-16z" class="d-hull"/>';
const gun = (cls: string, x = 0, y = 0) => `<g transform="translate(${x} ${y})" class="${cls}"><path d="M50 20h20v20H50z"/><path d="M55 20V9M65 20V9"/></g>`;
const you = (x: number, y: number) => `<path d="M${x} ${y}l5 18 16 8-1 5-15-2-2 5h-6l-2-5-15 2-1-5 16-8z" class="d-you"/>`;
const DRAW = {
  fly: `<circle cx="60" cy="62" r="26" class="d-band"/><path d="M60 56v12M54 62h12" class="d-hull"/><path d="M64 58 84 40" class="d-line"/><circle cx="87" cy="37" r="5" class="d-line"/><path d="M12 12v100M7 12h5M7 112h5" class="d-hull"/><path d="M12 48v30" class="d-ring-on"/><path d="M18 62h12" class="d-arrow"/>${you(60, 118)}`,
  crack: `${raider}${gun('d-gun')}<path d="M42 12V2h10M68 2h10v10M78 34v10M42 34v10" class="d-target"/><path d="M42 50h36" class="d-bar"/><path d="M30 148 56 62M90 148 64 62" class="d-shot"/>${you(60, 124)}`,
  rip: `${raider}${gun('d-hot', 0, 0)}<path d="M60 -2l12 12-12 12-12-12z" class="d-take" transform="translate(0 20)"/><path d="M60 122C52 96 68 70 60 44" class="d-line"/>${you(60, 122)}<path d="M94 118v28m-7-8 7 8 7-8" class="d-arrow"/>`,
  fire: `<path d="M44 74 20 6M46 72 34 2M48 72 50 2" class="d-pellet"/>${you(66, 78)}${gun('d-gun d-mounted', -13, 70)}<path d="M28 128h9v7h-9zM40 128h9v7h-9zM52 128h9v7h-9zM64 128h9v7h-9z" class="d-pips"/><path d="M76 128h9v7h-9zM88 128h9v7h-9z" class="d-spent"/>`,
  burn: `<path d="M60 0v34M40 14v30M80 14v30M24 34v22M96 34v22" class="d-band"/><path d="M60 6l9 9-9 9-9-9z" class="d-hull"/>${you(60, 62)}<path d="M54 98v34M60 100v46M66 98v34" class="d-line"/>`,
  run: `<path d="M-14 152Q60 104 134 152" class="d-take"/><path d="M-6 156l6-10M12 156l10-20M32 156l14-28M54 156l16-32M76 156l12-26M98 156l8-16" class="d-hatch"/><path d="M4 112q56-34 112 0M4 78q56-34 112 0M4 44q56-34 112 0" class="d-band"/><text x="118" y="104">×4</text><text x="118" y="70">×3</text><text x="118" y="36">×2</text>${you(60, 58)}`,
};

export function manualScreen(back: () => void): Screen {
  const step = (draw: keyof typeof DRAW, name: string, body: () => (Node | string)[]) => {
    const text = h('p', {});
    return { el: h('li', {}, h('div', { class: 'diagram', html: `<svg viewBox="0 -4 120 160" aria-hidden="true">${DRAW[draw]}</svg>` }), h('h3', {}, name), text), refresh: () => text.replaceChildren(...body()) };
  };
  const k = () => settings.keys;
  const steps = [
    step('fly', 'Fly', () => ['The mouse is your stick: off centre, the ship keeps turning. It turns best at half speed, in the bright part of the throttle.']),
    step('crack', 'Crack', () => ['Hold your crosshair on an enemy gun. Your cannon fires by itself until the armour gives.']),
    step('rip', 'Rip', () => ['Hold ', keycap(k().tether), ' to tether the glowing part, then pull away from it. Harder pull, faster rip.']),
    step('fire', 'Fire and throw', () => ['It bolts onto a mount: ', keycap(k().fire1), ' ', keycap(k().fire2), ' ', keycap(k().fire3), ' ', keycap(k().fire4), '. Hold a railgun, then let go. Burnt out, press once more to throw it.']),
    step('burn', 'Cross the dark', () => ['Press ', keycap(k().travel), ' to light the travel burn. Aim at a mark: dead ships and stations hold loose guns, and clearing out the guards mends your hull.']),
    step('run', 'Stay ahead', () => ['The front swallows everything it reaches, and it never stops. Close to it everything scores more, and your guns run hot.']),
  ];
  const keys = h('dl', { class: 'manual-keys' });
  const paint = () => {
    steps.forEach((s) => s.refresh());
    const b = k(), line = (codes: string[], what: string) => h('div', {}, h('dt', {}, codes.map(keycap)), h('dd', {}, what));
    keys.replaceChildren(
      line([b.forward, b.back], 'Throttle. It stays where you leave it. The mouse wheel does the same'),
      line([b.left, b.right, b.rise, b.sink], 'Thrust left, right, up and down without turning'),
      line([b.rollLeft, b.rollRight], 'Roll. Hard turns are quickest rolled, then pulled up'),
      line([b.drift], 'Hold to slide the way you were going with the nose free. Let go to kick off along it'),
      line([b.dash], 'Dash the way you\'re thrusting. Nothing hits you during it'),
      line([b.tether], 'On a rock or a great ship: swing. While towing something: throw it'),
      line([b.behind], 'Hold to look back at the front'),
      line([b.seat], 'Sit in the cockpit, or watch from outside'),
      line(['Escape'], 'Pause. You can leave a run and come back to it another day'),
    );
  };
  return { el: h('section', { class: 'sheet manual', 'aria-label': 'Flight manual' }, h('header', { class: 'sheet-head' }, h('h2', {}, 'Flight manual')), h('div', { class: 'sheet-body' }, h('ol', { class: 'loop' }, steps.map((s) => s.el)), keys), foot(back)), open: paint, back };
}
