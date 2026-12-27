/** Everything the player can change, saved in the browser. */
const CORE = ['forward', 'back', 'left', 'right', 'tether', 'drift', 'dash', 'fire1', 'fire2', 'fire3', 'fire4'] as const;
const OPEN = ['rollLeft', 'rollRight', 'rise', 'sink', 'travel', 'behind', 'seat'] as const;
export type Action = (typeof CORE)[number] | (typeof OPEN)[number];
/** Every action, and the ones the corridor game has. */
export const ACTIONS: readonly Action[] = [...CORE, ...OPEN];
export const CORRIDOR: readonly Action[] = CORE;
export const ACTION_NAMES: Record<Action, string> = {
  forward: 'Thrust forward', back: 'Reverse', left: 'Strafe left', right: 'Strafe right', tether: 'Tether: rip, grab, throw',
  drift: 'Drift', dash: 'Dash', fire1: 'Fire inner left mount', fire2: 'Fire inner right mount', fire3: 'Fire outer left mount', fire4: 'Fire outer right mount',
  rollLeft: 'Roll left', rollRight: 'Roll right', rise: 'Thrust up', sink: 'Thrust down', travel: 'Travel burn, on and off', behind: 'Look back at the front', seat: 'Cockpit or outside view',
};
/** With a throttle that stays where it's put, these do something a little different. */
export const OPEN_NAMES: Record<Action, string> = { ...ACTION_NAMES, forward: 'Throttle up', back: 'Throttle down, then reverse', left: 'Thrust left', right: 'Thrust right', drift: 'Cut the flight computer and slide' };

export interface Settings {
  sensitivity: number;
  invertY: boolean;
  mouseMode: 'relative' | 'stick';
  autoRoll: boolean;
  autoFire: boolean;
  keys: Record<Action, string>;
  resolution: 'auto' | 'high' | 'balanced' | 'fast';
  fov: number;
  glow: number;
  lens: boolean;
  shake: number;
  fps: boolean;
  master: number;
  effects: number;
  engine: number;
  interface: number;
  music: number;
  hudScale: number;
  scorePopups: boolean;
  hints: boolean;
  motion: 'system' | 'full' | 'reduced';
  softFlashes: boolean;
}

export const DEFAULTS: Settings = {
  sensitivity: 1, invertY: false, mouseMode: 'relative', autoRoll: false, autoFire: false,
  keys: { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', tether: 'KeyE', drift: 'ShiftLeft', dash: 'Space', fire1: 'Mouse0', fire2: 'Mouse2', fire3: 'KeyQ', fire4: 'KeyF', rollLeft: 'KeyZ', rollRight: 'KeyX', rise: 'KeyT', sink: 'KeyG', travel: 'KeyR', behind: 'KeyC', seat: 'KeyV' },
  resolution: 'auto', fov: 66, glow: 1, lens: true, shake: 1, fps: false,
  master: 0.6, effects: 1, engine: 0.8, interface: 0.8, music: 0.6,
  hudScale: 1, scorePopups: true, hints: true, motion: 'system', softFlashes: false,
};

const KEY = 'shockfront.settings';
const SPARE = ['KeyQ', 'KeyF', 'KeyR', 'KeyC', 'KeyV', 'KeyX', 'KeyZ', 'KeyG', 'KeyT', 'KeyB', 'KeyH', 'KeyY', 'KeyU', 'KeyN', 'KeyM', 'KeyJ', 'KeyK'];

function load(): Settings {
  const out = structuredClone(DEFAULTS);
  // The prototype kept these two on their own.
  const sens = localStorage.getItem('shockfront.sens'), vol = localStorage.getItem('shockfront.vol');
  if (sens) out.sensitivity = Number(sens) || 1;
  if (vol) out.master = Number(vol);
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const keys = { ...out.keys, ...saved.keys };
    // An action added since these were saved may want a key the player already uses. Theirs wins.
    for (const a of ACTIONS) {
      if (saved.keys?.[a] || !ACTIONS.some((b) => b !== a && keys[b] === keys[a])) continue;
      keys[a] = SPARE.find((k) => !Object.values(keys).includes(k)) ?? keys[a];
    }
    return { ...out, ...saved, keys };
  } catch { return out; }
}

export const settings: Settings = load();
const listeners = new Set<(s: Settings) => void>();
/** Runs now and after every change. */
export function onSettings(fn: (s: Settings) => void) { listeners.add(fn); fn(settings); }

export function change(patch: Partial<Settings>) {
  Object.assign(settings, patch);
  localStorage.setItem(KEY, JSON.stringify(settings));
  for (const fn of listeners) fn(settings);
}

// Kept in a variable: in Chrome, reading `matches` every frame stops the change event from ever firing.
const query = matchMedia('(prefers-reduced-motion: reduce)');
let systemReduced = query.matches;
query.addEventListener('change', (e) => { systemReduced = e.matches; for (const fn of listeners) fn(settings); });
export const reducedMotion = () => settings.motion === 'reduced' || (settings.motion === 'system' && systemReduced);

/** Give an action a key. If another action had it, the two swap, so nothing is ever left without a key. */
export function bind(action: Action, code: string): Action | null {
  const keys = { ...settings.keys }, other = ACTIONS.find((a) => a !== action && keys[a] === code) ?? null;
  if (other) keys[other] = keys[action];
  keys[action] = code;
  change({ keys });
  return other;
}

const NAMES: Record<string, string> = {
  Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Alt', AltRight: 'Right Alt',
  Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Enter', Escape: 'Esc', Tab: 'Tab', Backspace: 'Backspace', CapsLock: 'Caps Lock',
  Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=',
};
export const keyName = (code: string) => NAMES[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
