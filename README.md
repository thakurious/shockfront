# Shockfront

A star has exploded behind you, and it hasn't finished. Fly ahead of it through open space, crack the guns on whatever hunts you, rip them off with a tether, use them until they burn out, and throw what's left. There's no end but the one you come to.

[docs/quality-plan.md](docs/quality-plan.md) has the audit and the order of work, and [DESIGN.md](DESIGN.md) the visual rules.

## Play

```bash
npm install
npm run dev
```

Then open http://localhost:5173. It needs WebGPU: a current Chrome or Edge with graphics acceleration on. Headphones help.

| Input | Does |
|---|---|
| Mouse | Your stick. It stays where you put it, and the ship keeps turning until you centre it. Sideways turns and rolls |
| W S, wheel | Throttle. Stays where you leave it. The ship turns best in the bright band, around half speed |
| A D, T G | Thrust left, right, up, down |
| Z X | Roll |
| Left / right click, Q F | Fire the four mounts. Hold and release for the railgun. When a gun burns out, press again to throw it as a bomb |
| E (hold) | Tether: rip a cracked part, grab wreckage, or swing off a rock |
| E (tap) | Throw what you're carrying |
| Shift | Cut the flight computer: keep sliding with the nose free. Release to kick off |
| Space | Dash. Nothing can hit you during it, and ripping a part recharges it |
| R | Travel burn, on and off |
| C | Look back |
| V | Cockpit or chase view |
| Esc | Pause |

Your pulse cannon fires by itself at whatever is under the crosshair. Every key except Esc can be changed under Settings, Controls.

**The front** never stops. It destroys what it reaches for good. Close to it you score up to four times as much, and your guns run hot: they hit 50% harder and wear out twice as fast.

**Places**: six kinds of region, from ice fields to dead fleets, holding wrecks, rock fields, canyons and stations. Clear the guards from one and it mends a hull section.

**Enemies**: raiders, lancers with railguns, minelaying sappers, wardens that shield the others, and hulks. After about nine and a half minutes, named capital ships start to find you. Crack both armour doors to open up the reactor. Killing one restores your shield and a hull section.

**Saving**: your run is kept in the browser, and the title screen offers to continue it. Dying ends it. **Today's sky** gives everyone the same space for the day (UTC). Records and settings are kept in the browser too.

Add `?seed=7` for a fixed space, or `?bot` to watch the autopilot.

## The first game

`/classic.html` is the version before this one: a chase down a corridor in sectors, with three rings to choose from at the end of each. It still works, and shares the rules in `src/sim/world.ts`, the settings and the sounds, but nothing new goes into it. There, `` ` `` opens a tuning panel and browsers without WebGPU fall back to WebGL 2.

## Tuning

The numbers for guns, enemies and damage are in `src/tuning.ts`; the ones for flying are in `src/sim/helm.ts`, and for the front, places and pacing at the top of `src/sim/openWorld.ts`. During a run of the first game, press `` ` `` to change them live, then **Copy changes** to get the values worth keeping. Arena size and similar only apply to the next run.

## How it's put together

- `src/sim/` is the whole game with no graphics. It's seeded and tested headless. `openWorld.ts` holds the rules of open space, `space.ts` what's in it, `helm.ts` how the ship flies, `enemies.ts` the enemies.
- `src/open/` draws it: `openView.ts` keeps the scene in step, and `main.ts` runs the game around it, with `screens.ts` for the menus, `nav.ts` for marks and HUD, `save.ts` for the kept run and `log.ts` for the flight log and records.
- `src/forge/` builds every ship, gun, wreck and station in code from primitives, each from one number, in a worker (`src/open/yard.worker.ts`). Far ones are built roughly, and again properly when you come close.
- `src/sound/` is the sound: `sound.ts` turns events into sound in space, `score.ts` runs the music, `bank.ts` loads the effects.
- `src/hud/` is the interface in flight and `src/ui/` the menus: `shell.ts` handles screens, focus and the sweep between them, `components.ts` the controls, `theme.css` the tokens from DESIGN.md.
- `src/render/` and `src/main.ts` draw the first game.
- The simulation reports what happened as events; graphics, sound and HUD react to those and never change the rules.
- A ship is a list of parts (`PARTS` and `capitalParts` in `src/sim/enemies.ts`). The same list decides what you see, what shoots at you and what you can steal.

## Where the rest comes from

- **Cockpit**: a model in `public/models`. Everything else that used to be a model is now built in code; the old ones are in `assets/retired-models`.
- **Surfaces** (`src/open/surface.ts`): photo-scanned materials, all CC0. From [ambientCG](https://ambientcg.com): Rock035, Rock050, Rock058, Metal021, Metal024, Metal025, MetalPlates008, MetalPlates013, PaintedMetal012. From [Poly Haven](https://polyhaven.com): rock_3, dark_rock, rock_face_03, metal_plate, rusty_metal_04. `assets/packtex.py <folder of downloads> public/tex` packs them.
- **Explosions** (`src/open/blasts.ts`): four fluid simulations of burning fuel, solved once by `assets/sim/burst.py` (needs PyTorch, 2 to 5 minutes each), packed by `assets/sim/pack.py` into `public/fx/burst.bin`, and lit in the game.
- **Effects and music**: layered from professional recordings (Sonniss GameAudioGDC), and generated with Stable Audio 3. Both have licence terms worth reading before you publish or sell anything: [assets/sound/README.md](assets/sound/README.md).

## Checking it

```bash
npm test                 # rules, plus autopilots that fly whole runs
npm run build
node scripts/tour.mjs http://localhost:5173/ <folder> 1536x940   # needs the dev server
node scripts/tour-classic.mjs http://localhost:5173/classic.html <folder>
```

The tours click through every screen in headless Chrome, save a screenshot of each, and fail if one ends up in the wrong place or logs an error.

In the first game, `?bot=clumsy` is a worse pilot and `?webgl` forces the fallback.
`node scripts/shot.mjs <url> <folder> 2,6,12` saves screenshots at those seconds.

## Scrambled picture on some Linux machines

Chrome 159 on Wayland with Mesa 26.3 and Intel Lunar Lake shows WebGPU canvases cut into shuffled blocks at many window sizes. It's a browser or driver bug: a bare canvas without three.js does it too. `src/render/canvasGuard.ts` tests each size before using it and moves to the nearest one that displays correctly, usually 16 pixels away. Size the drawing buffer only through `sizeBuffer()` in `src/main.ts` and `size()` in `src/open/main.ts`, or the problem comes back.

`?noguard` turns it off. Headless Chrome doesn't show the bug, so screenshots from `scripts/shot.mjs` can't confirm the fix; check in a real window.
