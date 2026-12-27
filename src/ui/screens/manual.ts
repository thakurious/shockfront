import { settings } from '../../settings';
import { keycap } from '../components';
import { h } from '../dom';
import type { Screen } from '../shell';

/** Each step is drawn with the same marks the HUD uses for it, so the manual teaches the HUD too. */
const raider = '<path d="M50 40h20v18l38 16v14l-30-6-8 20H50l-8-20-30 6V74l38-16z" class="d-hull"/>';
const gun = (cls: string, x = 0, y = 0) => `<g transform="translate(${x} ${y})" class="${cls}"><path d="M50 20h20v20H50z"/><path d="M55 20V9M65 20V9"/></g>`;
const you = (x: number, y: number) => `<path d="M${x} ${y}l5 18 16 8-1 5-15-2-2 5h-6l-2-5-15 2-1-5 16-8z" class="d-you"/>`;
const DRAW = {
  crack: `${raider}${gun('d-gun')}<path d="M42 12V2h10M68 2h10v10M78 34v10M42 34v10" class="d-target"/><path d="M42 50h36" class="d-bar"/><path d="M30 148 56 62M90 148 64 62" class="d-shot"/>${you(60, 124)}`,
  rip: `${raider}${gun('d-hot', 0, 0)}<path d="M60 -2l12 12-12 12-12-12z" class="d-take" transform="translate(0 20)"/><path d="M60 122C52 96 68 70 60 44" class="d-line"/>${you(60, 122)}<path d="M94 118v28m-7-8 7 8 7-8" class="d-arrow"/>`,
  fire: `<path d="M44 74 20 6M46 72 34 2M48 72 50 2" class="d-pellet"/>${you(66, 78)}${gun('d-gun d-mounted', -13, 70)}<path d="M28 128h9v7h-9zM40 128h9v7h-9zM52 128h9v7h-9zM64 128h9v7h-9z" class="d-pips"/><path d="M76 128h9v7h-9zM88 128h9v7h-9z" class="d-spent"/>`,
  throw: `${raider.replace('<path', '<path transform="translate(8 -26)"')}<path d="M60 116C36 96 40 74 58 58" class="d-throw"/>${gun('d-hot', -14, 34)}${you(60, 122)}`,
  run: `<path d="M-14 152Q60 104 134 152" class="d-take"/><path d="M-6 156l6-10M12 156l10-20M32 156l14-28M54 156l16-32M76 156l12-26M98 156l8-16" class="d-hatch"/><path d="M4 112q56-34 112 0M4 78q56-34 112 0M4 44q56-34 112 0" class="d-band"/><text x="118" y="104">×4</text><text x="118" y="70">×3</text><text x="118" y="36">×2</text>${you(60, 58)}`,
  jump: `<circle cx="12" cy="34" r="17" class="d-ring"/><circle cx="60" cy="24" r="17" class="d-ring d-ring-on"/><circle cx="108" cy="34" r="17" class="d-ring"/><path d="M60 112V48m-8 9 8-9 8 9" class="d-line"/>${you(60, 116)}`,
};

export function manualScreen(back: () => void): Screen {
  const step = (draw: keyof typeof DRAW, name: string, body: () => (Node | string)[]) => {
    const text = h('p', {});
    return { el: h('li', {}, h('div', { class: 'diagram', html: `<svg viewBox="0 -4 120 160" aria-hidden="true">${DRAW[draw]}</svg>` }), h('h3', {}, name), text), refresh: () => text.replaceChildren(...body()) };
  };
  const steps = [
    step('crack', 'Crack', () => ['Hold your crosshair on an enemy gun. Your cannon fires by itself until the armour gives.']),
    step('rip', 'Rip', () => ['Hold ', keycap(settings.keys.tether), ' to tether the glowing part, then fly away from it. Harder pull, faster rip.']),
    step('fire', 'Fire', () => ['It bolts onto a free mount. Fire with ', keycap(settings.keys.fire1), ', ', keycap(settings.keys.fire2), ', ', keycap(settings.keys.fire3), ' or ', keycap(settings.keys.fire4), '. Hot guns hit harder but wear twice as fast. Hold a railgun, then let go.']),
    step('throw', 'Throw', () => ["Out of shots, it's a bomb. Click its button once more to throw it. Wreckage works too."]),
    step('run', 'Run', () => ['The front eats everything it reaches. Flying close to it multiplies your score and heats your guns.']),
    step('jump', 'Jump', () => ['Kills and rips charge your drive, faster near the front. When it is full, fly through a ring to choose the next sector.']),
  ];
  const keys = h('dl', { class: 'manual-keys' });
  const paint = () => {
    steps.forEach((s) => s.refresh());
    const { keys: b } = settings, line = (codes: string[], what: string) => h('div', {}, h('dt', {}, codes.map(keycap)), h('dd', {}, what));
    keys.replaceChildren(
      line(['Mouse'], 'Aim'),
      line([b.forward, b.left, b.back, b.right], 'Fly. With no key held you cruise'),
      line([b.drift], 'Drift: keep your momentum and turn freely. Let go to launch where you look'),
      line([b.dash], 'Dash. Nothing hits you during it, and a rip recharges it'),
      line([b.tether], 'On a rock or a Hulk: swing. While towing something: throw it'),
      line(['Escape'], 'Pause'),
    );
  };
  const el = h('section', { class: 'sheet manual', 'aria-label': 'Flight manual' },
    h('header', { class: 'sheet-head' }, h('h2', {}, 'Flight manual')),
    h('div', { class: 'sheet-body' }, h('ol', { class: 'loop' }, steps.map((s) => s.el)), keys),
    h('footer', { class: 'sheet-foot' }, h('button', { type: 'button', class: 'action', 'data-nav': true, 'data-first': true, 'data-sound': 'back', onclick: back }, 'Back')),
  );
  return { el, open: paint, back };
}
