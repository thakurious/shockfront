# Quality plan

Audit of the prototype at `4ee27b3`, 26 December 2026, and the order of work.

## What exists

- **Simulation** (`src/sim`, about 1,450 lines): seeded, headless, tested with bots that play whole runs. Reports events; nothing outside it changes the rules. This is the strongest part of the project and stays as it is structurally.
- **Rendering** (`src/render`): three.js r188 `WebGPURenderer` with TSL. One scene pass, bloom, a lens/aberration composite. Ships are merged boxes and cylinders with per-vertex paint. Particles are aged on the GPU, but written from the CPU (14,000 cap). The sky is baked once to a 4096 x 2048 texture.
- **Interface**: static HTML plus a single 2D canvas HUD. No components, tokens or router.
- **Sound**: synthesised, one bus, no music, stereo pan only.
- **Assets**: none. Everything is generated in code.
- **Speed**: 60 fps at 1536 x 940 on Intel Arc 140V (vsync-limited), resolution drops automatically below about 48 fps.

## Weaknesses, by effect on the player

| # | Problem | Evidence |
|---|---|---|
| 1 | **The premise isn't in the game.** There is no shockfront distance, no risk multiplier for flying close to it, no sectors and no jump choices. You fight waves in one fixed arena with the star as a backdrop | `world.ts` `updateWaves`, `sky.ts` |
| 2 | **Two mounts, not four**, so there is hardly a build to adapt. Guns run out of shots; nothing has heat or condition | `types.ts` `slots` |
| 3 | **Interface reads as a prototype**: web-page title screen, bare settings, a results screen with four numbers | baseline captures |
| 4 | **HUD hides decisions**: no reason for damage, no lock warning, no flight path while drifting, no hint of what a new gun will replace | `hud.ts` |
| 5 | **Ships are untextured boxes** with one shared material. No panel lines, decals, wear or damage states; the hero ship is about 30 primitives | `models.ts` |
| 6 | **One place**: the same asteroid field and sky every run | `buildArena`, `makeSky` |
| 7 | **The star washes out the fight.** Looking towards it, ships and HUD lose contrast | baseline captures |
| 8 | **Explosions are sparks and rim shells.** No smoke, fire, fragments of the actual hull or heat distortion. No shadows or ambient occlusion | `fx.ts`, `view.ts` |
| 9 | **Two enemy types, no factions** | `enemies.ts` |
| 10 | **Sound has no space or music**, and nothing distinguishes enemy guns from yours | `audio.ts` |

## Phases

Each phase ends playable, tested, and checked in screenshots of the running game.

| Phase | Contents | Status |
|---|---|---|
| **1. Identity and interface** | `DESIGN.md`, tokens and components, cinematic title scene, new HUD and targeting, module mounts, pause, settings with key bindings, manual, records, daily battlefield, results with flight recorder | Done, see below |
| **2. The premise** | Moving shockfront with distance and heat, risk multiplier, sectors and rings, three-way jump choice, four mounts, gun heat and wear, 10 to 15 minute difficulty curve, bots retuned to match | Done, see below |
| **3. Open space and the realistic look** | Seeded open space instead of the corridor, volumetric gas, real scale and light, the front as a wall, travel burn, textured ships, wrecks and worlds, no forced ending | Test page flyable, waiting for the user's verdict |
| **4. Weight, surfaces and effects** | Ships with mass, scanned materials, simulated explosions, hulls that break up | Built, see below |
| **5. Flight, supernova, clear space** | Elite-style handling, a front that moves, a sky that isn't grey cloud | Built, see below |
| **6. Cockpit** | First-person view with working instruments | Built, see below |
| **7. Regions** | Six kinds of space, stations, the canyon look | Built, see below |
| **8. Generated ships and wreckage** | Every hull, wreck, station and piece of debris built in code from a number | Built, see below |
| **9. Bigger, stranger enemies** | Five kinds of ship and three kinds of named capital ship, each with its own way of fighting | Built, see below |
| **10. Save and continue** | One run kept in the browser | Built, see below |
| **11. Weapons** | Guns, muzzle fire, tracers, hits, scars, blasts and mines rebuilt to look and behave like machines | Built, see below |
| **12. Sound and music** | Effects from professional recordings, a score that follows the fight | Built, see below |
| **13. One game** | Open space is the main page, with menus, settings, records and a daily sky | Built, see below |
| **14. Release checks** | Long runs, memory, production build. Other browsers and graphics cards are still open | Partly done, see below |

Phase 2 comes before graphics on purpose. The brief describes a chase, and no amount of rendering makes a fixed arena feel like one. It also decides how many mounts, sectors and factions phase 3 has to model.

Colab was planned for hull and rock textures, and for sound and music (now phase 12). Phase 1 didn't need it.

## Phase 1: what changed

- **Menus**: title with a live scene of the ship outrunning the star, settings, flight manual, records, pause and results. All work by mouse or keyboard.
- **HUD**: rebuilt around a plan of your ship. Each mount shows what it holds and what a new gun would replace. New marks for who hit you and from where, lock warnings and your flight path while drifting.
- **New features**: changeable keys, separate volume levels, graphics settings, HUD size, reduced motion, a daily battlefield, saved records, cause of death, and a flight recorder on the results screen.
- **Rules**: unchanged. The simulation now also reports what caused each hit.

This settled weaknesses 3 and 4.

### Checked

- 15 unit tests, typecheck and production build.
- The screen tour at 1536 x 940, 1280 x 720 and 720 x 900, with the main screens inspected by eye.
- Bot runs for the combat states, HUD at 140%, a 2560 x 1080 window, and the WebGL fallback.
- 60 fps in each on an Intel Arc 140V. One earlier bot run peaked at 32 ms a frame while taking screenshots; the cause wasn't looked into.

### Not checked

- A person playing with a mouse. Bots can't tell whether the HUD reads well in a fight.
- Sound by ear.
- A real browser window. Everything ran in headless Chrome, which doesn't show the scrambled-canvas bug described in the README.
- Firefox, Safari and other graphics cards.

## Phase 2: what changed

- **The front** moves down each sector behind you, 14 units a second in the first and about 23 by the tenth. It destroys rocks, wreckage and ships, burns your shield, then takes your hull.
- **Risk**: inside 780, 450 and 225 m of it, everything scores 2, 3 and 4 times as much and the drive charges itself that much faster.
- **Sectors**: six kinds, each with one gain and one cost. Three are offered at every jump; every third jump includes one that mends the hull.
- **Rings instead of a map screen**: you choose by flying through one, with the front still coming.
- **Four mounts**: Q and F fire the outer pair. A key you had already bound to something else is left alone.
- **Heat**: firing heats a gun, and so does the front. Hot guns do 1.5 times the damage and use two shots at a time.
- **Ships arrive in groups** that keep coming and growing for as long as you stay.

This settles weaknesses 1 and 2, and most of 6: sectors play differently, but still share one sky and one kind of rock.

### Run length

Twelve seeds each, played by the bots: the careful one lasts a median 12 minutes (7 to 13), the clumsy one 8.5 (3 to 10). The front ends most careful runs, enemy guns most clumsy ones. People will differ, so expect to tune `front`, `drive` and `groups` in `src/tuning.ts`.

### Not checked

The same as phase 1: no person has played it, nobody has listened to it, and it has only run in headless Chrome on one machine.

## Phase 3: the open space test

Decided with the user on 26 December 2026: the corridor and its look are replaced by an open, seeded space with a realistic look. It lives on its own page, `open.html`, until the user approves it. The game at `/` is unchanged.

- **Space** (`src/sim/space.ts`): wrecks, shattered moons, ship graveyards and planets, worked out from the seed as you come near.
- **The front** (`O.front` in `src/sim/openWorld.ts`): a sphere 640 km across at the start, growing. It closes faster the further ahead you are, slower than your ship when it's close, and takes places for good. Pressure waves run ahead of it.
- **Gas** (`src/open/gas.ts`): ray-marched at 0.42 scale with four sizes of noise, lit by the star. The front is drawn in the same pass, so it stands inside the gas.
- **No forced ending**: autopilots were run for up to 40 minutes on six seeds. Careful ones all survived. Sloppy ones died in fights after 17 to 34 minutes, except one that lasted the full 40. That was before the travel burn went from 5.2 to 6.6 km/s; the tests have passed since.

### Checked

- 32 tests, typecheck and production build. Keyboard and mouse control, pause, resume and the look-back key, in headless Chrome.
- 60 fps in every staged view at 1600 x 900 on an Intel Arc 140V. At 2560 x 1600 the one view tried held 60 with some frames at 30.

### Not checked, or not good enough yet

- Nobody has flown it. Speeds, distances and difficulty are guesses backed only by the autopilot.
- Sound by ear.
- The autopilot run sometimes drops frames (to 50 ms) for a second or two. Another program was compiling on the machine at the time; the cause isn't known.
- One region only (slate gas). No save and continue. Same two enemy types. The test page has no settings screen of its own.
- It needs WebGPU; there is no fallback.

## Phase 4: weight, surfaces and effects

Asked for by the user on 26 December 2026 after flying the test: camera closer, ships that take time to turn, and photorealistic surfaces and effects with some real physics behind them. Open space test only.

- **Weight**: the mouse moves the aim; the hull is swung after it by thrusters with limited torque (`O.helm`). Enemies obey the same rule (`MASS` in `src/sim/enemies.ts`). Guns fire at the aim, which can lead the nose by about 30 degrees.
- **Surfaces**: 14 scanned materials laid at true size over rocks, wrecks, guns and hulls, with wear, rust, soot and scorching on top.
- **Explosions**: simulated gas drawn as a volume. It shines by its temperature, its soot hides what's behind and takes the star's light, and ships and rocks cut through it.
- **Break-up**: a dead ship splits into pieces of its own hull that keep its speed and tumble. The big ship burns from inside for 1.7 seconds first.
- **Everything else redrawn**: sparks that fly straight and cool from white to red, exhaust, muzzle flashes, tracers, the rail shot's trail, shield hits, mines, smoke from damaged ships.

### Checked

- 34 tests, typecheck and production build. Keyboard, mouse, pause and look-back in headless Chrome. The game at `/` still runs.
- Every effect was staged frame by frame and looked at, except the bomb throw and the front swallowing a ship.
- Autopilots on six seeds with the new handling: careful ones lasted the full 40 minutes in 5 of 6 runs, sloppy ones died after 15 to 35.

### Not checked, or not good enough yet

- Frame rate is unsettled. The usual frame is 16.7 ms at 1600 x 900, explosions included, but about one in twenty takes 33 to 50 ms, with the worst at 67. At 960 x 540 it holds 60 without a miss, so the graphics card is at its limit. An Android emulator was running at the time; measure again without it.
- Handling has only been judged by tests, stills and the autopilot.
- Sound hasn't been redone to match the new explosions.
- The first load is about 15 MB heavier.

## Phase 5: flying a ship, a living supernova, clear space

Asked for by the user on 26 December 2026: handling closer to Elite Dangerous and ready for a first-person mode later, a supernova that feels dangerous instead of like a still image, and far less grey cloud. Open space test only.

- **Flight** (`src/sim/helm.ts`, `thrust()` in `src/sim/openWorld.ts`): the mouse is a stick, not a pointer. Roll is quickest, then pitch, and yaw is weak, so hard turns are rolled and pulled. Throttle stays where it's set, and turning is best around half speed. A flight computer holds the course within what the thrusters can do; Shift cuts it. Everything is worked out in the ship's own frame and knows nothing about the camera, so a cockpit view can use it unchanged.
- **Enemies** obey tighter limits than before and roll into their turns.
- **Camera**: on springs, pushed about by acceleration.
- **The front** (`src/open/fury.ts`): its pattern grows outward without end instead of sliding at you. Plumes burst from it, lightning runs through it, and both light the ship, shake the camera and make a sound. Its edge can be seen against black from far off.
- **Space** (`src/open/gas.ts`, `src/open/stars.ts`): clear near you. Further off, thin slate-blue veils with dark dust lanes, a few thicker banks, then stars, the band of the galaxy and two dim nebulae. The first version was nearly all black and the user rejected it. The sky is now matched to `docs/references/01-slate.jpg`: median brightness 9 to 14% away from the front (reference 15%), and 5 to 17% of it near-black (reference 3%). Loose gravel nearby shows your speed.

### Checked

- 37 tests, typecheck and production build. Stick, throttle, wheel, roll, thrust, travel burn, look-back and pause with real key and mouse events in headless Chrome. The game at `/` still runs.
- An autopilot fight at 1600 x 900 on an Intel Arc 140V: 60 fps, with three frames dropped (worst 50 ms) across six samples.
- Autopilots on six seeds: careful ones lasted the full 40 minutes in 4 of 6 runs and the other two died after 30 and 35. Sloppy ones mostly died after 10 to 23 minutes, sooner than in phase 4 (15 to 35).
- Pictures taken from the pilot's position while turning and fighting.

### Not checked, or not good enough yet

- Nobody has flown it. Turn rates, stick reach and difficulty are first guesses.
- The front's new sounds haven't been listened to.
- Early in the work the graphics card timed out once in the test browser. It hasn't happened again, and the cause isn't known.
- No cockpit view yet, only the flight model for it.
- The outer rim of a shock wave is a plain grey band when seen edge-on.

## Phase 6: the cockpit

`V` switches between the chase view and the pilot's seat (`src/open/cockpit.ts`). Mounts, contacts, shield, hull, speed and throttle are shown on three screens in the dashboard, so the flat HUD there is only what belongs on the glass. The canopy cracks when the hull is hit.

## Phase 7: regions

The user picked `docs/references/07-belt.jpg` as the look for the whole game: its colour, its textures, its light.

- **Six kinds of region** (`REGIONS` in `src/sim/space.ts`), each hundreds of kilometres across with its own gas, light, places and risks: slate gas, dust banks, ice, dead fleets, split worlds and ringed giants.
- **Canyons** with a way through, mining rigs clinging to the rock, and stations.

## Phase 8: generated ships and wreckage

Asked for by the user: nothing should repeat. `src/forge` builds hulls from primitives in a worker thread. One number decides a ship's class, sections, plating, paint and damage; the same number always gives the same ship.

- **Yours, theirs, wrecks, stations and debris** all come from it. A wreck is a real ship cut open, and a kill breaks into pieces of the hull you were shooting at.
- The downloaded and hand-made ship models are no longer used. They're in `assets/retired-models`, outside the build. The built game went from 36 to 17 MB.

## Phase 9: bigger, stranger enemies

| Ship | How it fights | What to do |
|---|---|---|
| Raider | Circles and strafes | Crack its flak cannon and take it |
| Lancer | Stands off nearly a kilometre, aims for 1.6 seconds, fires a rail shot, moves | Break its line, or close in |
| Sapper | Crosses your path and drops mines | Don't follow straight behind it |
| Warden | Covers nearby ships with a beam: they take 30% damage | Rip the emitter first |
| Hulk | Heavy, armoured, with a railgun and mines | Take the plates, then the guns |

- **Capital ships** are named, 780 m to 1 km long, and come in three sorts: broadside, carrier and lance. The first finds you after about nine and a half minutes. The reactor sits behind two armour doors and takes a fifth of the damage until both are cracked. Every gun can be ripped off. Being near one fouls your travel drive, so leaving takes time.
- **Reasons to fight**: a capital restores the shield and one hull section, and so does clearing the guards from a place (hull only).
- **Regions choose the company**: sappers in dust and canyons, lancers on ice and near rings, heavies around dead fleets.

## Phase 10: save and continue

The open space test keeps one run in the browser (`src/open/save.ts`), saved every five seconds, on pause and when the page closes. The cover offers Continue; starting a new run instead asks twice. Dying deletes it. Enemies aren't stored one by one: the same weight of ships finds you again a few seconds after you return.

## Phases 6 to 10: checks

### Checked

- 47 tests, typecheck and production build.
- In headless Chrome: closing the page and continuing, giving up a run, dying, the cockpit key, and the usual controls. The game at `/` still runs.
- Every enemy posed and looked at; each sort of capital fought by the autopilot, and one watched to its end.
- Outside view at 1280 x 720 on an Intel Arc 140V, in capital and mixed fights: 16.7 ms a frame, 5% slower than about 19, worst about 30.
- Autopilots, five runs of up to 30 minutes each: the careful one survived all five, the sloppy one survived one and died after 12 to 26 minutes in the others. Capitals took them 40 to 110 seconds.

### Not checked, or not good enough yet

- Nobody has flown it. Difficulty is judged only by autopilots, and people will find different things hard.
- Lancers almost never hit the autopilot and often get away. (Fixed in phase 14.)
- One carrier fight ran at 40 to 66 ms a frame. It didn't happen again and the cause isn't known.
- In the cockpit, frames slow to 24 to 35 ms at worst while fire fills the view.
- A capital's last explosion turns the screen nearly white for a moment. There's no reduced-flash setting on this page yet.
- Sound for the new ships was reused and adjusted, not listened to.

## Phase 11: weapons

The audit's complaint about effects held longest for the guns: glowing dots, coloured beams and rings.

- **The guns are machines** (`src/forge/guns.ts`): barrels, breeches, coils, feeds and soot, built in code. The same gun is on the enemy, on the tether and on your mount. Barrels recoil, heat up and glow, and a spent gun is burnt black.
- **Fire is fire** (`src/open/gunfire.ts`): a flash of a few frames that lights what's near, hot gas pushed out of the muzzle, smoke that hangs, shells thrown clear. All of it moves on with the speed of the ship that fired.
- **Hits say what they hit** (`src/open/scars.ts`): sparks leave along the glancing direction, and the round leaves chipped paint or a hole with edges that cool.
- **Railgun, flak, mines**: the coil charges visibly, the shot leaves a brief trail of hot metal instead of a beam; flak bursts are simulated fire with fragments; a mine opens, pulls and collapses.

## Phase 12: sound and music

- **Effects** (`assets/sound`): the synthesised sounds are gone. 62 cues, in about 120 versions, are layered from recordings of real guns, metal, machinery and explosions. A gun is a crack, a body, a tail and a mechanism.
- **Space** (`src/sound/sound.ts`): everything has a place and a distance. Far sounds lose their top end, the cockpit muffles the outside, and a big blast makes everything else step back for a moment.
- **Score** (`src/sound/score.ts`): a faint bed without a beat for each kind of region, two pieces for each. In a fight it comes up a little and drums fade in; five seconds after the last threat they start to leave. When the front is close, a piece for that takes over. Title and death have their own.
- Separate levels for effects, engines, interface and music in Settings, Sound.
- Sources and licences are in `assets/sound/README.md`.

## Phase 13: one game

- Open space is at `/`. The corridor game moved to `/classic.html`, and `/open.html` forwards to `/`.
- Title over a live scene of the star, with Continue, Today's sky, manual, records and settings. Pause, results with the flight recorder, and all keys can be changed.
- New settings: music, and **Soften flashes**, which holds back full-screen white.
- The hints that teach the first minute work here too.

## Phase 14: release checks

Fixed on the way:

- **Memory grew by about 70 MB a minute**, which would have ended an hour-long run. Distant wrecks kept their full detail, and the renderer kept a record of everything it had ever drawn. Far wrecks are now built roughly until you come close (`src/open/yard.ts`), and whatever leaves the scene is let go (`src/render/retire.ts`).
- **Lancers and capital railguns** aimed at where you were, so they never hit anything that moved. Now they aim where you'll be if you hold your course, and get better at it over the first ten minutes or so. Against a straight course they hit about 78% of the time, against steady turning about 2%.
- **Grain along the screen edge** when turning towards the front.

### Checked

- 51 tests, typecheck and production build.
- `scripts/tour.mjs` clicks through every screen of the built game, and `tour-classic.mjs` through the first one, without console errors, at 1024 x 640, 1600 x 900 and 1920 x 1080.
- 25 minutes of autopilot at 1280 x 720, through three regions and several capital fights: memory between 346 and 402 MB from start to end, a typical frame 16.7 ms, 1% of them above 17 to 50 ms, no console errors.
- Sound recorded from the running game: nothing clips. The score sits at about -29 dB when it's quiet and -25 dB in a fight, with weapons at -11 to -20 dB.

### Not checked, or not good enough yet

- **Nobody has listened to it.** Sounds and music were chosen and balanced by measuring them and looking at their spectrograms. Some may be wrong in ways only an ear can tell. Swap music in `assets/sound/picks.py`, effects in `cues.py`.
- Nobody but autopilots has flown it since the first tests. Their careful pilot survives half an hour on all test seeds, so a good player may find it easy for a long time.
- Only one graphics card (Intel Arc 140V) and one browser (Chrome on Linux).
- `public/music` is 53 MB. It streams while you play, but it makes the repository and the build that much bigger.

