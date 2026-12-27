import { ACTION_NAMES, CORRIDOR, DEFAULTS, change, type Action, type Settings } from '../../settings';
import { bindingRow, choice, slider, toggle } from '../components';
import { h } from '../dom';
import type { Screen } from '../shell';

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** `names` lets a game call the same action something else. `open` adds what only the open-space game has. */
export function settingsScreen(back: () => void, actions: readonly Action[] = CORRIDOR, names: Record<Action, string> = ACTION_NAMES, open_ = false): Screen {
  const note = h('p', { class: 'settings-note', role: 'status' });
  const bindings = actions.map((a) => bindingRow(a, (swapped) => {
    note.textContent = swapped ? `${names[swapped]} took the old key, so nothing is left without one.` : '';
    bindings.forEach((b) => b.refresh());
  }, names[a]));
  const tabs: { name: string; keys: (keyof Settings)[]; rows: { el: HTMLElement; refresh: () => void }[] }[] = [
    {
      name: 'Controls', keys: ['sensitivity', 'invertY', 'mouseMode', 'autoRoll', 'autoFire', 'keys'],
      rows: [
        slider('Mouse speed', 'sensitivity', 0.3, 2.5, 0.05, (v) => v.toFixed(2)),
        toggle('Invert vertical aim', 'invertY'),
        toggle('Auto-fire nose cannon', 'autoFire', 'Fires the built-in pulse cannon automatically when a target is under the crosshair'),
        ...(open_ ? [
          choice('Mouse flight', 'mouseMode', [['relative', 'Relative (crisp)'], ['stick', 'Virtual stick']], 'Relative stops turning when your hand stops; Virtual stick holds deflection like a joystick'),
          toggle('Auto-roll into turns', 'autoRoll', 'Banks the ship automatically on horizontal mouse movement'),
        ] : []),
        ...bindings,
      ],
    },
    {
      name: 'Graphics', keys: ['resolution', 'fov', 'glow', 'lens', 'shake', 'fps'],
      rows: [
        choice('Resolution', 'resolution', [['auto', 'Auto'], ['high', 'High'], ['balanced', 'Balanced'], ['fast', 'Fast']], 'Auto lowers it when frames run late'),
        slider('Field of view', 'fov', 55, 90, 1, (v) => `${v}°`),
        slider('Glow', 'glow', 0, 1.5, 0.05, pct),
        toggle('Lens distortion', 'lens', 'Colour fringing at speed and on impacts'),
        slider('Camera shake', 'shake', 0, 1.5, 0.05, pct),
        toggle('Frame rate counter', 'fps'),
      ],
    },
    {
      name: 'Sound', keys: ['master', 'music', 'effects', 'engine', 'interface'],
      rows: [slider('Master', 'master', 0, 1, 0.05, pct), slider('Music', 'music', 0, 1, 0.05, pct, 'Faint on its own, and rises when you are in a fight'), slider('Weapons and impacts', 'effects', 0, 1, 0.05, pct), slider('Your engines', 'engine', 0, 1, 0.05, pct), slider('Interface', 'interface', 0, 1, 0.05, pct)],
    },
    {
      name: 'Interface', keys: ['hudScale', 'scorePopups', 'hints', 'motion', 'softFlashes'],
      rows: [
        slider('HUD size', 'hudScale', 0.8, 1.4, 0.05, pct),
        toggle('Score pop-ups', 'scorePopups'),
        toggle('Flight hints', 'hints'),
        choice('Motion', 'motion', [['system', 'Follow system'], ['full', 'Full'], ['reduced', 'Reduced']], 'Reduced removes sweeps and camera shake'),
        ...(open_ ? [toggle('Soften flashes', 'softFlashes', 'Keeps great explosions and lightning from filling the screen with light')] : []),
      ],
    },
  ];
  const panes = tabs.map((t) => h('div', { class: 'settings-pane', role: 'tabpanel', 'aria-label': t.name, hidden: true }, t.rows.map((r) => r.el)));
  const heads = tabs.map((t, i) => h('button', { type: 'button', role: 'tab', 'data-nav': true, 'data-first': i === 0, onclick: () => pick(i) }, t.name));
  let open = 0;
  const refresh = () => { note.textContent = ''; tabs.forEach((t) => t.rows.forEach((r) => r.refresh())); };
  const pick = (i: number) => {
    open = i;
    heads.forEach((b, k) => b.setAttribute('aria-selected', String(k === i)));
    panes.forEach((p, k) => { p.hidden = k !== i; });
    refresh();
  };
  const reset = h('button', { type: 'button', class: 'quiet', 'data-nav': true, onclick: () => {
    change(Object.fromEntries(tabs[open].keys.map((k) => [k, structuredClone(DEFAULTS[k])])));
    refresh();
    note.textContent = `${tabs[open].name} settings are back to their defaults.`;
  } }, 'Reset this page');
  const el = h('section', { class: 'sheet settings', 'aria-label': 'Settings' },
    h('header', { class: 'sheet-head' }, h('h2', {}, 'Settings'), h('div', { class: 'tabs', role: 'tablist' }, heads)),
    h('div', { class: 'sheet-body' }, panes),
    h('footer', { class: 'sheet-foot' }, h('button', { type: 'button', class: 'action', 'data-nav': true, 'data-sound': 'back', onclick: back }, 'Back'), reset, note),
  );
  pick(0);
  return { el, open: () => pick(open), back };
}
