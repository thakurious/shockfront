import '@fontsource-variable/saira/standard.css';
import '@fontsource/b612/400.css';
import '@fontsource/b612/700.css';
import './ui/theme.css';
import './ui/menus.css';
import './hud/hud.css';
import * as THREE from 'three/webgpu';
import { Sound } from './sound/sound';
import { Hints } from './hints';
import { Hud } from './hud/hud';
import { Controls } from './input';
import { Recorder } from './recorder';
import { dailySeed, logRun, today } from './records';
import { CanvasGuard } from './render/canvasGuard';
import { View } from './render/view';
import { onSettings, reducedMotion, settings } from './settings';
import { Bot } from './sim/bot';
import type { Input, SimEvent } from './sim/types';
import { World } from './sim/world';
import { makeTuner } from './tuner';
import { manualScreen } from './ui/screens/manual';
import { pauseScreen } from './ui/screens/pause';
import { recordsScreen } from './ui/screens/records';
import { resultsScreen, type Result } from './ui/screens/results';
import { settingsScreen } from './ui/screens/settings';
import { titleScreen } from './ui/screens/title';
import { Shell } from './ui/shell';

/** `demo` is the bot flying behind an idle title screen. */
type Mode = 'title' | 'demo' | 'play' | 'pause' | 'over';
const $ = <E extends HTMLElement = HTMLElement>(q: string) => document.querySelector<E>(q)!;
const params = new URLSearchParams(location.search);
/** `?bot` lets the bot play a real run, for checking the game without hands. */
const botPlays = params.has('bot');
const DEMO_AFTER = 45_000;

const canvas = $<HTMLCanvasElement>('#game');
const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance', forceWebGL: params.has('webgl') });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const view = new View(renderer);
const hud = new Hud($<HTMLCanvasElement>('#marks'), $('#hud'));
const sound = new Sound();
const hints = new Hints($('#hint'));
const tuner = makeTuner();
const recorder = new Recorder();
const controls = new Controls(canvas, () => { if (mode === 'play' && !botPlays) pause(); });

let mode: Mode = 'title';
let world = new World(newSeed());
let bot: Bot | null = null;
let daily: string | null = null;
let result: Result;
let freeze = 0; // hit-stop: real seconds left almost frozen
let slow = 1;
let diedAt = 0;
let quality = 1; // lowered when the GPU can't keep up
let touched = performance.now(); // last sign of a person, for the demo

function newSeed() { return Number(params.get('seed')) || (Math.random() * 2 ** 31) | 0; }

// ---- Screens ----

const shell = new Shell($('#ui'), (s) => sound.ui(s));
/** Settings, manual and records open over either the title or a paused run, and go back to it. */
const home = () => shell.show(mode === 'pause' ? 'pause' : 'title');
const open = (name: string) => () => shell.show(name);
shell.add('title', titleScreen({ launch: () => void launch(false), daily: () => void launch(true), manual: open('manual'), settings: open('settings'), records: open('records') }));
shell.add('settings', settingsScreen(home));
shell.add('manual', manualScreen(home));
shell.add('records', recordsScreen(home));
shell.add('pause', pauseScreen(() => recorder.data, () => world.gates.map((g) => g.to), { resume, restart: () => { logRun(recorder.data, daily); void launch(daily !== null); }, settings: open('settings'), manual: open('manual'), end: () => finish(false) }));
shell.add('results', resultsScreen(() => result, () => void launch(daily !== null), toTitle, (s) => sound.ui(s)));

function setMode(m: Mode) {
  mode = m;
  document.documentElement.dataset.mode = m;
  hud.show(m === 'play');
  if (m === 'play') return;
  controls.unlock();
  hints.update(null);
}

function toTitle() {
  setMode('title');
  touched = performance.now();
  shell.show('title');
}

async function launch(asDaily: boolean) {
  sound.start();
  if (!botPlays) await controls.lock();
  daily = asDaily ? today() : null;
  world = new World(daily ? dailySeed(daily) : newSeed());
  world.autoFire = botPlays || settings.autoFire;
  bot = botPlays ? new Bot(params.get('bot') === 'clumsy' ? 1 : 0) : null;
  view.load(world);
  recorder.reset();
  hud.reset();
  freeze = 0; slow = 1; diedAt = 0;
  setMode('play');
  shell.show(null);
}

function pause() {
  setMode('pause');
  shell.show('pause', { sweep: false });
}

async function resume(): Promise<boolean> {
  sound.start();
  tuner.hide();
  if (!(await controls.lock())) return false;
  setMode('play');
  shell.show(null, { sweep: false });
  return true;
}

function finish(died: boolean) {
  result = { run: recorder.data, before: logRun(recorder.data, daily), daily, died };
  setMode('over');
  shell.show('results');
}

function startDemo() {
  world = new World(newSeed());
  bot = new Bot();
  slow = 1;
  view.load(world);
  mode = 'demo';
  document.documentElement.dataset.mode = 'demo';
}

// ---- Simulation ----

function react(e: SimEvent) {
  view.handle(e, world);
  if (mode === 'demo') { if (e.t === 'dead') { slow = 0.22; diedAt = performance.now(); } return; }
  recorder.handle(e, world);
  hud.handle(e, world);
  sound.handle(e, world);
  if (!botPlays) hints.handle(e);
  switch (e.t) {
    case 'rip': freeze = 0.075; break;
    case 'kill': freeze = Math.max(freeze, e.enemy === 'hulk' || e.enemy === 'capital' ? 0.13 : 0.03); break;
    case 'hurt': if (e.hull) freeze = 0.1; break;
    case 'dead': slow = 0.22; diedAt = performance.now(); document.documentElement.dataset.mode = 'dying'; break;
  }
}

/** Advance the game. Rendering always shows the exact current moment, so motion is smooth at any refresh rate. */
function advance(input: Input, dt: number) {
  const steps = Math.max(1, Math.ceil(dt / (1 / 110))), h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const now = bot ? bot.think(world, h) : i ? { ...input, dYaw: 0, dPitch: 0 } : input;
    world.step(now, h);
    if (mode === 'play') recorder.tick(world, h);
    const events = world.events;
    world.events = [];
    for (const e of events) react(e);
  }
}

let last = performance.now();
function frame(now: number) {
  const real = Math.min(0.05, Math.max(0.0005, (now - last) / 1000));
  if (now - last < 200) watchSpeed((now - last) / 1000);
  last = now;
  sound.at(mode === 'pause' ? 'pause' : mode === 'over' || (mode === 'play' && world.player.dead) ? 'dead' : mode === 'play' ? 'play' : 'title');
  if (mode !== 'play') sound.frame(world, false, undefined, real);
  if (mode === 'title') {
    view.stage.frame(shell.current === 'title' ? 'title' : 'sheet');
    view.renderStage(real, reducedMotion());
    if (shell.current === 'title' && now - touched > DEMO_AFTER) startDemo();
    return;
  }
  if (mode === 'pause') { view.render(world, 0); return; }

  let dt = real;
  if (freeze > 0) { freeze -= real; dt *= 0.06; }
  if (world.player.dead) {
    slow = Math.min(1, slow + real * 0.35);
    dt *= slow;
    if (mode === 'play' && diedAt && now - diedAt > 1900) finish(true);
    if (mode === 'demo' && now - diedAt > 2500) startDemo();
  }
  advance(controls.read(), dt);
  view.render(world, dt);
  if (mode !== 'play') return;
  hud.frame(world, view, dt, 1000 / stats.ms);
  hints.update(botPlays ? null : world, dt);
  sound.frame(world, true, undefined, real);
}

// ---- Display ----

// On Auto, drop resolution rather than frame rate on slower GPUs.
let slowFrames = 0;
export const stats = { ms: 16, frames: 0 };
function watchSpeed(real: number) {
  stats.frames++;
  stats.ms += (real * 1000 - stats.ms) * 0.05;
  slowFrames = stats.ms > 21 ? slowFrames + 1 : 0;
  if (settings.resolution === 'auto' && slowFrames > 80 && pixelRatio() > 0.7) {
    quality *= 0.85;
    slowFrames = 0;
    sizeBuffer();
  }
}

/** Read fresh each time: the display's scale changes when the window moves to another monitor. */
function pixelRatio() {
  switch (settings.resolution) {
    case 'high': return Math.min(devicePixelRatio, 2);
    case 'balanced': return Math.min(devicePixelRatio, 1);
    case 'fast': return Math.min(devicePixelRatio, 1) * 0.7;
    default: return Math.max(Math.min(devicePixelRatio, 1.5) * quality, 0.6);
  }
}
let guard: CanvasGuard | null = null;
let ready = false;
/** The only place the drawing buffer is sized, so no size reaches the screen without passing the guard. */
function sizeBuffer() {
  const w = Math.max(1, Math.floor(innerWidth * pixelRatio())), h = Math.max(1, Math.floor(innerHeight * pixelRatio()));
  renderer.setDrawingBufferSize(...(guard?.safeSize(w, h) ?? [w, h]), 1);
}

let settle = 0;
function resize() {
  // CSS stretches the old buffer while a window is being dragged; it's redone once, when the dragging stops.
  clearTimeout(settle);
  settle = window.setTimeout(sizeBuffer, 120);
  view.resize(innerWidth, innerHeight);
  hud.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 2));
}

let resolution = settings.resolution;
onSettings((s) => {
  sound.setLevels(s);
  world.autoFire = botPlays || s.autoFire;
  view.tune({ fov: s.fov, glow: s.glow, lens: s.lens, shake: reducedMotion() ? 0 : s.shake });
  view.calm = reducedMotion();
  document.documentElement.dataset.motion = reducedMotion() ? 'reduced' : 'full';
  if (s.resolution !== resolution) { resolution = s.resolution; quality = 1; if (ready) sizeBuffer(); }
});

// ---- Input that isn't flying ----

for (const type of ['mousemove', 'mousedown', 'keydown'] as const) addEventListener(type, (e) => {
  touched = performance.now();
  // Browsers only allow sound after a click or key, so the first one also wakes the menu up.
  if (type !== 'mousemove') sound.start();
  // Anything ends the demo, and does nothing else: the click that wakes the menu shouldn't also press a button.
  if (mode === 'demo') { e.preventDefault(); e.stopImmediatePropagation(); setMode('title'); }
}, { capture: true });
addEventListener('keydown', (e) => {
  if (e.code === 'Backquote' && (mode === 'play' || mode === 'pause')) {
    if (mode === 'play') pause();
    if (tuner._hidden) tuner.show(); else tuner.hide();
    return;
  }
  if (document.activeElement === document.body && shell.current && e.code === 'Escape') shell.back();
});
addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play' && !botPlays) pause(); });

try {
  await Promise.all([renderer.init(), document.fonts.load("700 80px 'Saira Variable'"), document.fonts.load("700 14px 'B612'")]);
  if (!params.has('noguard')) guard = new CanvasGuard(renderer);
  sizeBuffer();
  ready = true;
  resize();
  await view.init();
  view.renderStage(0, true);
  $('#loading').remove();
  setMode('title');
  if (botPlays) void launch(params.has('daily'));
  else shell.show('title');
  renderer.setAnimationLoop(frame);
} catch (err) {
  console.error(err);
  $('#loading').textContent = "This browser couldn't start 3D graphics. Try a current version of Chrome, Edge or Firefox.";
}

// For checking the game from outside (scripts/shot.mjs, scripts/tour.mjs).
Object.assign(window, { shockfront: { sound, get world() { return world; }, get mode() { return mode; }, get screen() { return shell.current; }, get webgpu() { return (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true; }, stats, get pixelRatio() { return pixelRatio(); }, get guard() { return guard; } } });
