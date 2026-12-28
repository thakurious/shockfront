// A guided tour of the running game, for looking hard at what it draws.
// node scripts/tour.mjs <url> <outdir> <steps.mjs> [width height]
// The steps file exports a list of { name, js, wait } — `js` runs in the page with `T` (see below) to hand.
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';

const [url, out, file, width = '2560', height = '1440'] = process.argv.slice(2);
const steps = (await import(pathToFileURL(file).href)).default;
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: +width, height: +height } });
let said = 0;
page.on('console', (m) => { if (m.type() !== 'debug' && said++ < 6) console.log(`[${m.type()}] ${m.text().slice(0, 900)}`); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url);
await page.waitForFunction(() => window.open_?.stats.frames > 5, null, { timeout: 60000 });
await page.evaluate(() => window.open_.launch(false));
await page.waitForFunction(() => window.open_.mode === 'play' && window.open_.world.time > 0.5, null, { timeout: 60000 });
await page.evaluate(() => {
  const o = window.open_;
  o.world.helm.throttle = 0; o.world.invulnerable = true;
  const V = (x, y, z) => o.world.player.pos.clone().set(x, y, z), Q = () => o.world.helm.quat;
  window.T = {
    get w() { return o.world; },
    /** The worlds of the system, biggest first. */
    worlds() { return [...o.world.space.planetsNear(o.world.origin, Infinity)]; },
    /** Put the ship somewhere (in the system's own coordinates). */
    put(abs) { const w = o.world; w.player.pos.copy(abs).sub(w.origin); w.player.vel.set(0, 0, 0); },
    /** Turn the ship to face a point, with `up` roughly overhead. */
    face(abs, up) {
      const w = o.world, f = abs.clone().sub(w.origin).sub(w.player.pos).normalize(), u = (up ?? V(0, 1, 0)).clone();
      const r = f.clone().cross(u).normalize(); u.copy(r).cross(f);
      const m = new (o.view.camera.matrixWorld.constructor)().makeBasis(r, u, f.clone().negate());
      Q().setFromRotationMatrix(m);
    },
    /** Stand `far` radii from a world's centre, off towards (sunward, north, sideways) mixed as given, and look at it (or past it by `aim` radii sideways/up). */
    orbit(p, far, sun = 0.5, north = 0.3, side = 0.8, aim = [0, 0]) {
      const w = o.world, s = w.star.clone().sub(p.pos).normalize(), n = p.axis.clone(), e = s.clone().cross(n).normalize();
      const d = s.multiplyScalar(sun).addScaledVector(n, north).addScaledVector(e, side).normalize();
      this.put(p.pos.clone().addScaledVector(d, far * p.radius));
      this.face(p.pos.clone().addScaledVector(e, aim[0] * p.radius).addScaledVector(n, aim[1] * p.radius), n);
    },
    /** Milliseconds a frame, measured over a number of them. */
    async time(frames = 60) { await this.run(20); const a = performance.now(); await this.run(frames); return +((performance.now() - a) / frames).toFixed(1); },
    hold(on = true) { o.forced.hold = on; },
    tick(dt = 0.05) { o.forced.next = dt; },
    /** Let the clock run for a number of frames, so the camera and what's around catch up. */
    run(frames = 40, dt = 0.03) { return new Promise((done) => { const go = () => { if (frames-- <= 0) return done(); o.forced.next = dt; requestAnimationFrame(go); }; go(); }); },
    /** Nothing on the glass and no cockpit round it: just what's out there. */
    bare(on = true) { for (const id of ['hud', 'marks', 'nav', 'ui']) document.getElementById(id).style.visibility = on ? 'hidden' : ''; o.view.cockpit = true; o.view.cabin.scene.visible = !on; },
    V,
  };
});
for (const s of steps) {
  let got = s.js ? await page.evaluate(s.js) : undefined;
  // A step can hand back a frame it caught itself, mid-motion: { grab: <data url>, as: <name> }.
  if (got?.grab) { writeFileSync(`${out}/${got.as}.png`, Buffer.from(got.grab.split(',')[1], 'base64')); got = got.as; }
  await page.waitForTimeout((s.wait ?? 1) * 1000);
  if (s.name) await page.screenshot({ path: `${out}/${s.name}.png` });
  console.log(s.name ?? '-', got === undefined ? '' : JSON.stringify(got), `${(await page.evaluate(() => window.open_.stats.ms)).toFixed(1)}ms`);
}
await browser.close();
