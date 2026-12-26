# Shockfront

An endless arcade space brawler for the browser. Crack the guns on enemy ships, rip them off with a tether, use them until they burn out, then throw what's left.

This is the **feel test**: one ship, one battlefield, two enemy types and three stolen weapons, to find out whether that loop is fun before building more around it.

## Play

```bash
npm install
npm run dev
```

Best in Chrome or Edge, which use WebGPU. Browsers without it fall back to WebGL 2.

| Input | Does |
|---|---|
| Mouse | Aim. The pulse cannon fires by itself at whatever is under the crosshair |
| W A S D | Fly |
| E (hold) | Tether: rip a cracked part, grab wreckage, or swing off a rock |
| E (tap) | Throw what you're carrying |
| Left / right click | Fire stolen weapons. Hold and release for the railgun. When one burns out, click to throw it as a bomb |
| Shift | Drift: keep your momentum and turn freely. Release to launch where you're looking |
| Space | Dash. Nothing can hit you during it, and ripping a part recharges it |
| Esc | Pause |
| ` | Tuning panel |

## Tuning

Every number that affects feel is in `src/tuning.ts`. During a run, press `` ` `` to change them live, then **Copy changes** to get the values worth keeping. Arena size and similar only apply to the next run.

## How it's put together

- `src/sim/` is the whole game with no graphics. It's seeded and tested headless.
- `src/render/` draws it: `view.ts` syncs the scene, `fx.ts` has particles and beams, `sky.ts` the supernova, `models.ts` the kitbashed ships.
- The simulation reports what happened as events; graphics, sound and HUD react to those and never change the rules.
- A ship is a list of parts (`CHASSIS` in `src/sim/enemies.ts`). The same list decides what you see, what shoots at you and what you can steal.

## Checking it

```bash
npm test                 # rules, plus bots that play whole runs at two skill levels
npm run build
```

Add `?bot` to the URL to watch the bot play, `?bot=clumsy` for a worse one, `?seed=5` for a fixed battlefield and `?webgl` to force the fallback.
`node scripts/shot.mjs <url> <folder> 2,6,12` saves screenshots at those seconds.

## Scrambled picture on some Linux machines

Chrome 159 on Wayland with Mesa 26.3 and Intel Lunar Lake shows WebGPU canvases cut into shuffled blocks at many window sizes. It's a browser or driver bug: a bare canvas without three.js does it too. `src/render/canvasGuard.ts` tests each size before using it and moves to the nearest one that displays correctly, usually 16 pixels away. Size the drawing buffer only through `sizeBuffer()` in `src/main.ts`, or the problem comes back.

`?noguard` turns it off. Headless Chrome doesn't show the bug, so screenshots from `scripts/shot.mjs` can't confirm the fix; check in a real window.
