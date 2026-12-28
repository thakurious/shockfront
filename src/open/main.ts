import '@fontsource-variable/saira/standard.css';
import '@fontsource/b612/400.css';
import '@fontsource/b612/700.css';
import '../ui/theme.css';
import '../ui/menus.css';
import '../hud/hud.css';
import './open.css';
import * as THREE from 'three/webgpu';
import { Hints } from '../hints';
import { Hud } from '../hud/hud';
import { Controls } from '../input';
import { dailySeed, today } from '../records';
import { CanvasGuard } from '../render/canvasGuard';
import { COL } from '../render/palette';
import { ACTIONS, keyName, onSettings, OPEN_NAMES, reducedMotion, settings } from '../settings';
import { OpenBot } from '../sim/openBot';
import { OpenWorld } from '../sim/openWorld';
import { REGIONS } from '../sim/space';
import type { SimEvent } from '../sim/types';
import { Sound } from '../sound/sound';
import { settingsScreen } from '../ui/screens/settings';
import { Shell } from '../ui/shell';
import { enter, Log } from './log';
import { Nav } from './nav';
import { OpenView } from './openView';
import { drop, keep, kept, keptLog } from './save';
import { manualScreen, pauseScreen, recordsScreen, resultsScreen, titleScreen, type Result } from './screens';
import { TITLE_SHOT, titleWorld } from './title';

// Tracers and sparks here are hot metal, not neon. The interface keeps its own colours.
Object.assign(COL, { player: [1.0, 0.92, 0.8], pulse: [1.7, 1.35, 0.95], rail: [1.35, 1.2, 1.75], flak: [1.9, 1.15, 0.45], mine: [0.9, 1.35, 1.05], threat: [2.1, 0.62, 0.26], hot: [2.3, 1.05, 0.4] });

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
/** `?seed=7` flies one particular space, `?bot` lets the autopilot play, for checking the game without hands. */
const params = new URLSearchParams(location.search), botPlays = params.has('bot');
const canvas = $<HTMLCanvasElement>('game');
const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const seed = () => Number(params.get('seed')) || (Math.random() * 2 ** 31) | 0;
/** A run left unfinished, unless this page was opened to look at some other space. */
const unfinished = () => { const s = botPlays ? null : kept(); return s && (!params.get('seed') || Number(params.get('seed')) === s.seed) ? s : null; };
/** `dead` is the few seconds after the last hull section goes, before the results. */
type Mode = 'load' | 'title' | 'play' | 'pause' | 'dead' | 'over';
let mode: Mode = 'load';
const lobby = titleWorld();
let world = lobby, bot: OpenBot | null = null, result: Result;
let freeze = 0, slow = 1, diedAt = 0, last = performance.now(), quality = 1, slowFrames = 0;
const stats = { ms: 16, frames: 0 };
const view = new OpenView(renderer), hud = new Hud($<HTMLCanvasElement>('marks'), $('hud'), 'hauler'), nav = new Nav($<HTMLCanvasElement>('nav')), sound = new Sound(), hints = new Hints($('hint')), log = new Log();
const controls = new Controls(canvas, () => { if (mode === 'play' && !botPlays) pause(); });

// ---- Screens ----

const shell = new Shell($('ui'), (s) => sound.ui(s));
const home = () => shell.show(mode === 'pause' ? 'pause' : 'title'), open = (name: string) => () => shell.show(name);
shell.add('title', titleScreen(unfinished, { resume: () => void fly(), launch: () => void launch(false), daily: () => void launch(true), manual: open('manual'), settings: open('settings'), records: open('records') }));
shell.add('settings', settingsScreen(home, ACTIONS, OPEN_NAMES, true));
shell.add('manual', manualScreen(home));
shell.add('records', recordsScreen(home));
shell.add('pause', pauseScreen(() => log.data, () => (world.place ? `${world.place.name}, ${world.regions[0].name}` : world.regions[0].name), { resume, settings: open('settings'), manual: open('manual'), leave: () => { stow(); toTitle(); }, end: () => finish(false) }));
shell.add('results', resultsScreen(() => result, () => void launch(log.data.daily !== null), toTitle, (s) => sound.ui(s)));

function setMode(m: Mode) {
  mode = m;
  document.documentElement.dataset.mode = m;
  if (m === 'dead') return;
  hud.show(m === 'play');
  if (m === 'play') return;
  nav.clear();
  controls.unlock();
  hints.update(null);
}
/** Put a world on screen. */
function show(w: OpenWorld) {
  world = w;
  world.controlMode = { relative: !botPlays && settings.mouseMode === 'relative', autoRoll: !botPlays && settings.autoRoll };
  world.autoFire = botPlays || settings.autoFire;
  view.showcase = w === lobby ? TITLE_SHOT : null; view.lookBack = false; view.load(w); hud.reset(); freeze = 0; slow = 1; diedAt = 0;
}
function toTitle() { setMode('title'); show(lobby); shell.show('title'); }

/** Put the run away as it stands. */
function stow() { if (!botPlays && !world.player.dead && world !== lobby && world.time > 5) keep(world.save(), log.pack()); }
/** A run given up for another still counts. */
function bury() { const s = kept(), d = keptLog(); if (s && d) enter(d); drop(); }

/** Leave the menus: the mouse has to be taken in the same click. */
async function board(make: () => void) {
  sound.start();
  if (!botPlays) await controls.lock();
  make();
  bot = botPlays ? new OpenBot(0.35) : null;
  setMode('play');
  shell.show(null);
}
const launch = (asDaily: boolean) => board(() => { bury(); const day = asDaily ? today() : null; show(new OpenWorld(day ? dailySeed(day) : seed())); log.begin(world, day); });
/** Go on with the run that was left, or start one. */
const fly = () => board(() => { const s = unfinished(); show(s ? OpenWorld.resume(s) : new OpenWorld(seed())); log.resume(world, s && keptLog()); });

function pause() { stow(); setMode('pause'); shell.show('pause', { sweep: false }); }
async function resume(): Promise<boolean> {
  sound.start();
  if (!(await controls.lock())) return false;
  setMode('play');
  shell.show(null, { sweep: false });
  return true;
}
function finish(died: boolean) {
  if (!botPlays) drop();
  result = { run: log.data, before: enter(log.data), died };
  setMode('over');
  shell.show('results');
}
/** Which seat you watch from is remembered between visits. */
function seat(inside: boolean) { view.cockpit = inside; try { localStorage.setItem('shockfront.seat', inside ? 'in' : 'out'); } catch { /* Private window: it just isn't remembered. */ } }

// ---- Simulation ----

function react(e: SimEvent) {
  log.handle(e, world); view.handle(e, world); hud.handle(e, world); sound.handle(e, world);
  if (!botPlays) hints.handle(e);
  switch (e.t) {
    case 'rip': freeze = 0.07; break;
    case 'kill': freeze = Math.max(freeze, e.enemy === 'capital' ? 0.2 : e.enemy === 'hulk' ? 0.12 : 0.03); break;
    case 'hurt': if (e.hull) freeze = 0.1; break;
    case 'place': nav.say(e.name, {
      driveShear: 'Mid-jump drive shear — prototype hardware drifting in the gap',
      convoyAmbush: 'Convoy ambush — escort hulks and scattered armory racks',
      brokenWheel: 'Broken ring-station — armory racks still powered',
      tidalCrack: 'Tidal moon-crack — trapped mining hauler inside the fault',
      derelictDreadnought: 'Derelict dreadnought carcass — high-grade prototype salvage',
      wreck: 'One great ship, broken. Loose guns aboard',
      belt: 'What is left of a moon',
      graveyard: 'Ships that did not get away',
      canyon: 'Room to fly between the walls',
      station: 'Nobody answered. Guns still in the racks',
    }[e.kind] ?? ''); break;
    case 'region': nav.say(e.name, REGIONS[e.kind].about, 5); break;
    case 'zone': nav.say(`Zone ${e.zone} — ${e.name}`, 'Deepening system threat · stronger weapons ahead', 5.2); break;
    case 'escaped': nav.say(`${e.system} Escaped`, `Heliopause breached (+${e.score.toLocaleString('en')} pts) · Endless flight unlocked`, 7); break;
    case 'taken': if (e.world) { nav.say(`${e.name} is gone`, `The front reached it · ${keyName(settings.keys.behind)} to look back`, 5); nav.flare(); } else nav.say(`${e.name} is gone`, 'The front reached it'); break;
    case 'travel': if (e.state === 'off' && e.why === 'ambush') nav.say('Pulled out of the burn', 'Hunters ahead', 2.6); break;
    case 'capital': {
      const how = { broadside: 'Guns all round it. Come in over the bow or the stern', carrier: 'It keeps launching raiders. Break its bay guns to slow it', lance: 'One great gun, straight ahead of it. Get behind it, or behind a rock' }[e.ship.style];
      if (e.state === 'arrive') nav.say(e.ship.name, how, 6.5); else if (e.state === 'killed') nav.say(`${e.ship.name} is destroyed`, e.mended ? 'Its stores mend one hull section' : 'Shield restored', 5); else nav.say(`${e.ship.name} has lost you`, '');
      break;
    }
    case 'cleared': nav.say(e.critical ? `${e.name} — Critical Salvage!` : `${e.name} is clear`, e.critical ? 'Critical bonus + shield surge & hull repair' : e.mended ? 'Stores aboard mend one hull section' : 'Nobody left to stop you'); break;
    case 'dead': if (!botPlays) drop(); slow = 0.22; diedAt = performance.now(); setMode('dead'); break;
  }
}

let nextStow = 0;
function frame(now: number) {
  const real = Math.min(0.05, Math.max(0.0005, (now - last) / 1000));
  if (now - last < 200) watch((now - last) / 1000);
  last = now;
  if (mode === 'load') return;
  sound.at(mode === 'title' || mode === 'pause' || mode === 'play' ? mode : 'dead');
  sound.inside = mode === 'play' && view.cockpit && !view.lookBack;
  sound.frame(world, mode === 'play', load(), real);
  if (mode === 'title') { view.render(world, real); return; }
  if (mode === 'pause') { view.render(world, 0); return; }
  let dt = real;
  if (forced.hold) { dt = forced.next; forced.next = 0; }
  else if (freeze > 0) { freeze -= real; dt *= 0.06; }
  if (world.player.dead) {
    slow = Math.min(1, slow + real * 0.3); dt *= slow;
    if (mode === 'dead' && now - diedAt > 3200) finish(true);
  }
  if (mode === 'play' && now > nextStow) { nextStow = now + 5000; stow(); }
  const input = { ...controls.read() }, steps = Math.max(1, Math.ceil(dt * 110)), h = dt / steps;
  if (forced.travel) input.travel = true;
  for (let i = 0; i < steps; i++) {
    world.step(bot ? bot.think(world, h) : i ? { ...input, dYaw: 0, dPitch: 0 } : input, h);
    if (mode === 'play') log.tick(world, h);
    const events = world.events; world.events = [];
    for (const e of events) react(e);
  }
  view.lookBack = mode === 'play' && (controls.held('behind') || forced.back);
  document.documentElement.dataset.view = view.cockpit && !view.lookBack ? 'cockpit' : 'outside';
  document.documentElement.dataset.back = String(view.lookBack);
  view.render(world, dt);
  if (mode !== 'play') { hud.show(false); nav.clear(); hints.update(null); return; }
  hud.frame(world, view, dt, 1000 / stats.ms);
  nav.draw(world, view, dt);
  hints.update(botPlays || world.travel !== 'off' ? null : world, dt);
}
/** How hard the ship is working, for the ear. */
function load() {
  const { throttle, twist, shove } = world.helm;
  return { thrust: Math.max(Math.abs(throttle) * 0.75, Math.min(1.6, world.felt.length() / 60)), jets: Math.min(1, (Math.abs(twist.x) + Math.abs(twist.y) * 0.5 + Math.abs(twist.z)) * 0.5 + (Math.abs(shove.x) + Math.abs(shove.y)) * 0.5) };
}

// ---- Display ----
let guard: CanvasGuard | null = null;
/** Rays through the gas for each screen pixel, each way: as shipped, and the least a struggling machine is taken down to. */
const FINE = 0.56, COARSE = 0.44;
const ratio = () => { switch (settings.resolution) { case 'high': return Math.min(devicePixelRatio, 2); case 'balanced': return Math.min(devicePixelRatio, 1.25); case 'fast': return Math.min(devicePixelRatio, 1) * 0.75; default: return Math.max(Math.min(devicePixelRatio, 1.75) * quality, sharpest()); } };
/** Hulls, rock and lettering are never drawn coarser than the screen's own pixels: a slow machine gives up detail in the fire first, where it shows least. */
const sharpest = () => Math.min(devicePixelRatio, 1);
let fire = FINE;
function size() { const w = Math.max(1, Math.floor(innerWidth * ratio())), h = Math.max(1, Math.floor(innerHeight * ratio())); renderer.setDrawingBufferSize(...(guard?.safeSize(w, h) ?? [w, h]), 1); }
function watch(real: number) {
  stats.frames++;
  stats.ms += (real * 1000 - stats.ms) * 0.05;
  slowFrames = stats.ms > 28 ? slowFrames + 1 : 0;
  if (settings.resolution === 'auto' && !params.has('fixed') && slowFrames > 120) {
    slowFrames = 0;
    if (fire > COARSE) { fire = Math.max(COARSE, fire - 0.085); view.fineness = fire; } else if (ratio() > sharpest() + 0.01) { quality *= 0.9; size(); }
  }
}
let settle = 0;
function resize() { clearTimeout(settle); settle = window.setTimeout(size, 120); view.resize(innerWidth, innerHeight); hud.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 2)); nav.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 2)); }
let resolution = settings.resolution, ready = false;
onSettings((s) => {
  sound.setLevels(s);
  world.controlMode = { relative: !botPlays && s.mouseMode === 'relative', autoRoll: !botPlays && s.autoRoll };
  world.autoFire = botPlays || s.autoFire;
  view.tune({ fov: s.fov, glow: s.glow, lens: s.lens, shake: reducedMotion() ? 0 : s.shake });
  view.calm = reducedMotion(); view.softFlashes = s.softFlashes;
  document.documentElement.dataset.motion = reducedMotion() ? 'reduced' : 'full';
  if (s.resolution !== resolution) { resolution = s.resolution; quality = 1; fire = FINE; view.fineness = fire; if (ready) size(); }
});

// ---- Input that isn't flying ----

// Browsers only allow sound after a click or a key, so the first of either also wakes the menu up.
for (const type of ['mousedown', 'keydown'] as const) addEventListener(type, () => sound.start(), { capture: true });
addEventListener('resize', resize);
addEventListener('keydown', (e) => {
  if (e.code === settings.keys.seat && !e.repeat && mode === 'play') seat(!view.cockpit);
  if (document.activeElement === document.body && shell.current && e.code === 'Escape') shell.back();
});
addEventListener('wheel', (e) => { if (mode === 'play' && controls.locked) { const h = world.helm; h.throttle = Math.max(0, Math.min(1, h.throttle - Math.sign(e.deltaY) * 0.1)); } }, { passive: true });
addEventListener('pagehide', () => { if (mode === 'play') stow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play' && !botPlays) controls.unlock(); });

/** For checking from outside. */
const forced = { travel: false, back: false, /** Stop the clock, and let through only what's put in `next`. */ hold: false, next: 0 };
Object.assign(window, { open_: { get world() { return world; }, get mode() { return mode; }, get screen() { return shell.current; }, view, stats, forced, fly, launch, sound, log, get ratio() { return ratio(); } } });

try {
  await Promise.all([renderer.init(), document.fonts.load("600 30px 'Saira Variable'"), document.fonts.load("700 14px 'B612'")]);
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error('no WebGPU');
  if (!params.has('noguard')) guard = new CanvasGuard(renderer);
  size(); resize(); ready = true;
  view.onFront = (what, near, side) => { if (mode === 'play') sound.front(what, near, side); };
  await view.init();
  try { view.cockpit = params.has('cockpit') || localStorage.getItem('shockfront.seat') === 'in'; } catch { /* As above. */ }
  show(lobby);
  view.render(world, 0);
  $('loading').remove();
  setMode('title');
  if (botPlays) void fly(); else shell.show('title');
  renderer.setAnimationLoop(frame);
} catch (err) {
  console.error(err);
  $('loading').textContent = 'Shockfront needs a browser with WebGPU, such as a current Chrome or Edge with graphics acceleration switched on.';
}
