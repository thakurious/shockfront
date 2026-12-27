# Shockfront design

These rules cover the menus and HUD of both the open-space game (`/`) and the first game (`/classic.html`). Where they differ, open space comes first. Tokens live in `src/ui/theme.css`. Colours the canvas and 3D scene need are in `src/render/palette.ts`. If this file and the code disagree, fix one of them in the same change.

## The idea

You are flying a salvaged ship away from an exploding star, bolting stolen guns onto it as you go. Two things follow, and they drive every screen:

1. **The ship is the interface.** Stolen parts are shown on a plan of your ship, at the mount they are bolted to. There is no separate inventory.
2. **The front is the only spectacle.** The star lights the world, and its edge, one thin hot arc, is the only decorative shape in the interface. It cuts the wordmark, marks the selected menu item and sweeps the screen between menus. In flight it is a real thing coming up behind you, and it stays the only bright mass on screen: soot lit from behind, white only along its edge.

Everything else is instrument: flat, dark, quiet and exact.

## Colour

Bone is information. Every other colour answers one question.

| Token | Value | Means |
|---|---|---|
| `--bone` / `-2` / `-3` | `#e8e2d4` `#aaa598` `#767269` | Text and marks: primary, secondary, inactive |
| `--ice` | `#a6dce8` | Yours: shield, engines, tether, flight path |
| `--take` | `#ff8a3d` | Take it, use it, now: cracked parts, hot and burnt-out guns, the primary action, the front and what it pays |
| `--threat` | `#ff4534` | It is about to hurt you, or just did |
| `--rail` `--flak` `--mine` | `#b9a4ec` `#f0b750` `#82d8a8` | Weapon identity, same as its glow in the world |
| `--void` / `--plate` | `#07080a` | Backgrounds |

Rules:
- Red is never decoration. If nothing is trying to kill you, there is no red on screen.
- Colour never carries a meaning alone. Threats are triangles, takeable parts are diamonds, targets are brackets, weapons have icons.
- No glows, gradients or tinted glass on interface elements. Light belongs to the world. The one exception is dark shading behind text that would otherwise vanish in front of the star.

## Type

- **Saira** (variable width) for names and actions: wordmark, headings, menu items, buttons. The expanded cut is only for the wordmark and result headings.
- **B612** for anything you read as data. Airbus commissioned it for cockpit displays; its digits are all one width, so numbers don't jitter.
- Scale: 12, 14, 16, 20, 28, 44, 72, wordmark. Nothing smaller than 12.
- Sentence case everywhere except the wordmark and keycaps.
- Distances are metres: one simulation unit is 3 m (`M_PER_U`).

## Space and shape

- Spacing: 4, 8, 12, 16, 24, 32, 48, 72.
- Square corners. Hairlines separate groups; boxes only surround things that are physically plates (module mounts, keycaps) or need a surface to be read against a bright sky.
- Curves are reserved for the front and for things that really are round (shield, cannon cone).

## HUD zones

| Zone | Holds | Why there |
|---|---|---|
| Crosshair, within 100 px | Aim, target, ammo arcs, drift, incoming fire | Your eyes are here in a fight |
| Bottom centre | Ship plan: shield ring, hull sections, dash, four mounts laid out as they sit on the ship | Below the real ship, same orientation |
| Top centre | The chase: front, you and the rings on one line, with distance, risk and drive | The one thing you must always be able to check |
| Top left | Sector and the hostiles in it | Checked between fights |
| Top right | Score, multiplier and its timer | Checked between fights |
| Screen edge | Off-screen enemies | Points where to turn |

In open space the chase line at the top centre is just the distance to the front, and the top left names the place you're in. A capital ship within reach adds one block at the top centre: its name, a bar for its reactor, and what still stands in the way (doors, guns). The bar turns `--take` once the reactor is open. In the cockpit, the ship plan, mounts and contacts move onto the dashboard screens.

World-anchored marks are drawn on a 2D canvas (`src/hud/marks.ts`). Fixed instruments are DOM (`src/hud/instruments.ts`) and only touched when a value changes. The HUD reads the simulation and never writes to it.

**Choosing where to go happens in the world.** In open space, places are marked with a name and a distance, and you fly to one. In the first game, the three jump rings carry their own labels: name, what you gain, what it costs. There is no map screen, because the front doesn't wait while you read one. The pause screen repeats the three for anyone who wants to think. A ring's text must match its numbers in `src/sim/sectors.ts`; a test checks that.

Labels near the crosshair have an order: incoming fire, your own state, target, rings, prompts, score. When two would overlap, the later one moves (`Marks.label`). Target name and range always sit in the same place under the ring.

Quiet by default: an item gets brighter or larger only when it needs a decision. Weapon plates call out a burnt-out gun, the mounts preview what a towed gun will do, and shield warnings move next to the crosshair only when the shield is down.

## Motion

| Token | Time | For |
|---|---|---|
| `--t-tick` | 90 ms | Hover, press, a value changing |
| `--t-state` | 200 ms | An element changing state |
| `--t-move` | 380 ms | Something travelling: the menu marker, a part bolting on (spring) |
| `--t-front` | 700 ms | The front crossing the screen between menus |

- Things leave faster than they arrive.
- Nothing loops unless a state is still true (burnt-out gun, rail lock). Flashing stays under 3 per second.
- "Reduce motion" (follows the system by default) turns sweeps into fades, and removes screen shake and springs.
- Input is never blocked by an animation. The results screen accepts "Fly again" while it is still counting.

## Sound

- **Recorded, not synthesised.** Every effect is layered from real guns, metal and machinery: a crack, a body, a tail. If it could come out of a toy, it's wrong.
- **Weight is low and late.** The crack comes first, the thump under it, the tail last. Big things are slower and lower than small ones, not just louder.
- **Distance is heard.** Far sounds lose their top end and arrive quietly. What hits your own hull is close, dull and dry; in the cockpit, the outside is muffled.
- **The score stays faint.** One slow bed for each kind of region, without drums. Percussion only comes in when something is trying to kill you, the whole score rises a little with it, and it drains away once you've been safe for a few seconds. When the front is close, dread takes over from the region.
- **A big blast owns the moment.** Engines and score step back under it, then return.

The levels are in `src/sound/sound.ts` and `src/sound/score.ts`.

## Weapons

- A gun is a machine: barrel, breech, recoil, feed, soot. It's built in `src/forge/guns.ts`, and it looks the same on the enemy, on the tether and on your mount.
- Fire is real fire: a short flash that lights what's near it, hot gas, smoke that hangs and drifts, and shells and sparks that fly on with the ship's own speed. No glow sprites, rings or coloured beams.
- A round leaves a mark: chipped paint, a hole with hot edges that cools, sparks in the direction it glanced off.
- Weapon colours belong to the HUD. In the world, metal is metal and heat is orange to white.

## Icons

24 px grid, 1.5 px strokes, square ends, drawn in `src/ui/icons.ts`. Each part is a front or side view of its actual model, so what you see on the enemy is what appears on your mount.

## Components

| Component | File | Used by |
|---|---|---|
| `menu()` with sliding front marker | `ui/components.ts` | Title, pause, results |
| `slider` `choice` `toggle` `bindingRow` | `ui/components.ts` | Settings |
| `keycap` | `ui/components.ts` | Hints, manual, settings, plates |
| Flight recorder strip | `ui/recorderStrip.ts` | Pause, results |
| Mount plate and ship plan | `hud/instruments.ts` | HUD |
| `Shell` (screens, sweep, focus, back) | `ui/shell.ts` | All menus |

## Words

Name things the way a pilot would say them mid-fight: crack, rip, throw, mount, hull, front, ring, jump. Say what happened and what to do. No lore labels, serial numbers or fake telemetry: if a number is on screen, the simulation produced it.
