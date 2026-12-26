import '@fontsource/saira-condensed/500.css';
import '@fontsource/saira-condensed/700.css';
import './style.css';
import * as THREE from 'three/webgpu';
import { Sound } from './audio';
import { Hints } from './hints';
import { Hud } from './hud';
import { Controls } from './input';
import { CanvasGuard } from './render/canvasGuard';
import { CSS } from './render/palette';
import { View } from './render/view';
import { Bot } from './sim/bot';
import type { Input, SimEvent } from './sim/types';
import { World } from './sim/world';
import { makeTuner } from './tuner';

type Mode = 'title' | 'play' | 'pause' | 'over';
const $ = <E extends HTMLElement = HTMLElement>(q: string) => document.querySelector<E>(q)!;
const params = new URLSearchParams(location.search);
/** `?bot` lets the bot play a real run, for checking the game without hands. */
const botPlays = params.has('bot');
const store = {
  get: (k: string, d: number) => Number(localStorage.getItem(`shockfront.${k}`) ?? d),
  set: (k: string, v: number) => localStorage.setItem(`shockfront.${k}`, String(v)),
};

const canvas = $<HTMLCanvasElement>('#game');
const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance', forceWebGL: params.has('webgl') });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const view = new View(renderer);
const hud = new Hud($<HTMLCanvasElement>('#hud'));
const sound = new Sound();
const hints = new Hints($('#hint'));
const tuner = makeTuner();
const controls = new Controls(canvas, () => { if (mode === 'play' && !botPlays) setMode('pause'); });

let mode: Mode = 'title';
let world = new World(newSeed());
let bot: Bot | null = new Bot();
let freeze = 0; // hit-stop: real seconds left almost frozen
let slow = 1;
let overAt = 0;
let quality = 1; // lowered when the GPU can't keep up

function newSeed() { return Number(params.get('seed')) || (Math.random() * 2 ** 31) | 0; }

function setMode(m: Mode) {
  mode = m;
  $('#title').hidden = m !== 'title';
  $('#pause').hidden = m !== 'pause';
  $('#over').hidden = m !== 'over';
  $('#stats').hidden = m === 'title';
  if (m !== 'play') { controls.unlock(); hints.update(null); }
  if (m !== 'play') sound.frame(world, false);
  if (m === 'title') {
    const best = store.get('best', 0);
    $('#title .best').textContent = best ? `Your best: ${best.toLocaleString()}` : '';
    hud.clear();
  }
}

async function launch() {
  sound.start();
  if (!botPlays) await controls.lock();
  world = new World(newSeed());
  bot = botPlays ? new Bot(params.get('bot') === 'clumsy' ? 1 : 0) : null;
  view.load(world);
  hud.reset();
  freeze = 0; slow = 1;
  setMode('play');
}

async function resume() {
  sound.start();
  tuner.hide();
  // Browsers refuse to recapture the mouse for about a second after Esc; staying paused is the honest answer.
  if (await controls.lock()) setMode('play');
}

function endRun() {
  const best = store.get('best', 0), top = world.score > best;
  if (top) store.set('best', world.score);
  $('#over h2').textContent = top ? 'New best' : 'Burnt out';
  $('#over .tally').innerHTML = `<b>${world.score.toLocaleString()}</b> points${top || !best ? '' : `, best ${best.toLocaleString()}`}<br>Wave ${world.wave}, ${world.kills} kills, ${world.rips} parts ripped off`;
  overAt = performance.now();
  setMode('over');
}

let waveTimer = 0;
function banner(text: string, seconds: number) {
  $('#wave').textContent = text;
  waveTimer = seconds;
}

function react(e: SimEvent) {
  view.handle(e, world);
  if (mode === 'title') return;
  sound.handle(e, world);
  if (!botPlays) hints.handle(e);
  switch (e.t) {
    case 'rip': freeze = 0.075; hud.popup(e.pos, `RIPPED +${e.score}`, CSS.hot, 25); break;
    case 'kill':
      freeze = Math.max(freeze, e.enemy === 'hulk' ? 0.13 : 0.03);
      hud.popup(e.pos, `+${e.score}${e.how === 'throw' || e.how === 'bomb' ? ' THROWN' : e.how === 'friendly fire' ? ' FRIENDLY FIRE' : ''}`, CSS.text, e.enemy === 'hulk' ? 32 : 21);
      break;
    case 'spark': if (e.kind === 'hull') hud.hit(); break;
    case 'hurt':
      if (e.hull) freeze = 0.1;
      $('#hurt').style.opacity = String(e.hull ? 1 : Math.min(0.7, 0.2 + e.amount * 0.014));
      break;
    case 'wave': banner(`Wave ${e.n}`, 1.6); break;
    case 'dead': slow = 0.22; overAt = performance.now(); break;
  }
}

/** Advance the game. Rendering always shows the exact current moment, so motion is smooth at any refresh rate. */
function advance(input: Input, dt: number) {
  const steps = Math.max(1, Math.ceil(dt / (1 / 110))), h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const now = bot ? bot.think(world, h) : i ? { ...input, dYaw: 0, dPitch: 0 } : input;
    world.step(now, h);
    const events = world.events;
    world.events = [];
    for (const e of events) react(e);
  }
}

const shown = { score: 0 };
function updateStats(dt: number) {
  shown.score += (world.score - shown.score) * (1 - Math.exp(-14 * dt));
  if (world.score < shown.score || world.score - shown.score < 1) shown.score = world.score;
  $('#score').textContent = Math.round(shown.score).toLocaleString();
  const chain = $('#chain');
  chain.style.opacity = world.chain > 0 ? '1' : '0';
  chain.firstElementChild!.textContent = `x${world.mult}`;
  (chain.lastElementChild as HTMLElement).style.setProperty('--left', `${(world.chainTimer / 5.5) * 100}%`);
  waveTimer -= dt;
  $('#wave').style.opacity = String(Math.max(0, Math.min(1, waveTimer * 2.5)) * (mode === 'play' ? 1 : 0));
  const hurt = $('#hurt');
  hurt.style.opacity = String(Math.max(0, Number(hurt.style.opacity) - dt * 1.8));
}

// Drop resolution rather than frame rate on slower GPUs.
let slowFrames = 0;
export const stats = { ms: 16, frames: 0 };
function watchSpeed(real: number) {
  stats.frames++;
  stats.ms += (real * 1000 - stats.ms) * 0.05;
  slowFrames = stats.ms > 21 ? slowFrames + 1 : 0;
  if (slowFrames > 80 && pixelRatio() > 0.7) {
    quality *= 0.85;
    slowFrames = 0;
    sizeBuffer();
  }
}

/** Read fresh each time: the display's scale changes when the window moves to another monitor. */
const pixelRatio = () => Math.max(Math.min(devicePixelRatio, 1.5) * quality, 0.6);
let guard: CanvasGuard | null = null;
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

let last = performance.now();
function frame(now: number) {
  const real = Math.min(0.05, Math.max(0.0005, (now - last) / 1000));
  if (now - last < 200) watchSpeed((now - last) / 1000);
  last = now;
  if (mode === 'pause') { view.render(world, 0); return; }

  let dt = real;
  if (freeze > 0) { freeze -= real; dt *= 0.06; }
  if (world.player.dead) {
    slow = Math.min(1, slow + real * 0.35);
    dt *= slow;
    if (mode === 'play' && now - overAt > 1500) endRun();
    // The demo behind the title just starts over.
    if (mode === 'title' && now - overAt > 2500) { world = new World(newSeed()); bot = new Bot(); slow = 1; view.load(world); }
  }
  advance(controls.read(), dt);
  view.render(world, dt);
  if (mode === 'play') {
    hud.draw(world, view, dt, view.time);
    hints.update(botPlays ? null : world);
    sound.frame(world, true);
  } else hud.clear();
  updateStats(real);
}

$('#title').addEventListener('click', () => void launch());
$('#over').addEventListener('click', () => { if (performance.now() - overAt > 400) void launch(); });
$('#pause').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('.small')) return;
  void resume();
});
$('#quit').addEventListener('click', () => { endRun(); });
addEventListener('keydown', (e) => {
  if (e.code === 'Backquote' && mode !== 'title') {
    if (mode === 'play') setMode('pause');
    if (tuner._hidden) tuner.show(); else tuner.hide();
    return;
  }
  if (e.code !== 'Enter' && e.code !== 'Space') return;
  if ((e.target as HTMLElement).tagName === 'BUTTON' || e.repeat) return;
  if (mode === 'title') void launch();
  else if (mode === 'over' && performance.now() - overAt > 700) void launch();
});
addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play' && !botPlays) setMode('pause'); });

const sens = $<HTMLInputElement>('#sens'), vol = $<HTMLInputElement>('#vol');
sens.valueAsNumber = controls.sensitivity = store.get('sens', 1);
vol.valueAsNumber = sound.volume = store.get('vol', 0.6);
sens.addEventListener('input', () => store.set('sens', (controls.sensitivity = sens.valueAsNumber)));
vol.addEventListener('input', () => { store.set('vol', vol.valueAsNumber); sound.setVolume(vol.valueAsNumber); });

try {
  await renderer.init();
  if (!params.has('noguard')) guard = new CanvasGuard(renderer);
  sizeBuffer();
  resize();
  await view.init();
  view.load(world);
  $('#loading').remove();
  setMode('title');
  if (botPlays) void launch();
  renderer.setAnimationLoop(frame);
} catch (err) {
  console.error(err);
  $('#loading').textContent = "This browser couldn't start 3D graphics. Try a current version of Chrome, Edge or Firefox.";
}

// For checking the game from outside (scripts/shot.mjs).
Object.assign(window, { shockfront: { get world() { return world; }, get mode() { return mode; }, get webgpu() { return (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true; }, stats, get pixelRatio() { return pixelRatio(); }, get guard() { return guard; } } });
