// Goes through the whole game with real clicks and keys, and saves a picture of each screen.
// node scripts/tour.mjs <url> <outdir> [width x height]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [base = 'http://localhost:5173/', out = 'shots', size = '1536x864'] = process.argv.slice(2);
const [width, height] = size.split('x').map(Number);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width, height } });
const problems = new Set(), failed = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.add(m.text().slice(0, 300)); });
page.on('pageerror', (e) => problems.add(e.message));
page.on('response', (r) => { if (r.status() >= 400) problems.add(`${r.status()} ${r.url()}`); });
const state = () => page.evaluate(() => { const g = window.open_, { state: audio, cues, music } = g.sound.report; return { mode: g.mode, screen: g.screen, ms: +g.stats.ms.toFixed(1), t: +g.world.time.toFixed(1), audio, cues, music }; });
const wait = (ms) => page.waitForTimeout(ms);
const shot = async (name, ms = 900) => { await wait(ms); await page.screenshot({ path: `${out}/${name}.png` }); console.log(name, JSON.stringify(await state())); };
const expect = async (what, mode, screen) => { const s = await state(); if (s.mode !== mode || s.screen !== screen) failed.push(`${what}: wanted ${mode}/${screen}, got ${s.mode}/${s.screen}`); };
const click = (name) => page.locator('.screen:not([hidden]):not([inert]) button', { hasText: name }).filter({ visible: true }).first().click();
const load = async () => { await page.goto(base); await page.waitForFunction(() => window.open_?.mode === 'title', null, { timeout: 90000 }); await wait(800); };
const pause = async () => { await page.evaluate(() => document.exitPointerLock()); await wait(900); };

await load();
await shot('01-title', 2500); await expect('load', 'title', 'title');
await click('Settings'); await shot('02-settings-controls'); await expect('open settings', 'title', 'settings');
for (const t of ['Graphics', 'Sound', 'Interface']) { await page.getByRole('tab', { name: t }).click(); await shot(`03-settings-${t.toLowerCase()}`, 300); }
await page.keyboard.press('Escape'); await wait(900); await expect('Esc from settings', 'title', 'title');
await click('Flight manual'); await shot('04-manual'); await click('Back'); await wait(900);
await click('Records'); await shot('05-records-empty'); await click('Back'); await wait(900);

await click('Launch'); await shot('06-launch', 3000); await expect('launch', 'play', null);
await page.keyboard.down('KeyW'); await wait(3500); await page.keyboard.up('KeyW');
await page.keyboard.press('KeyV'); await shot('07-cockpit'); await page.keyboard.press('KeyV'); await wait(1500);
await pause(); await shot('08-pause', 0); await expect('losing the mouse pauses', 'pause', 'pause');
await wait(1200); await click('Resume'); await wait(700); await expect('resume', 'play', null);
await pause(); await click('Main menu'); await shot('09-continue', 1500); await expect('leave', 'title', 'title');
const left = await page.evaluate(() => JSON.parse(localStorage.getItem('shockfront.run')).time);
await click('Continue'); await wait(1200); await expect('continue', 'play', null);
if (Math.abs((await state()).t - left) > 3) failed.push('continuing did not pick the run up where it was');
await page.evaluate(() => { const w = window.open_.world; for (let i = 0; i < 9; i++) { w.player.grace = 0; w.hurtPlayer(300, w.player.pos.clone().addScalar(5), 'flak'); } });
await shot('10-dying'); await shot('11-results', 5000); await expect('death', 'over', 'results');
await click('Fly again'); await wait(7000); await expect('fly again', 'play', null);
await pause(); await click('End this run'); await wait(300); await expect('ending a run asks first', 'pause', 'pause');
await click('Really end'); await wait(1500); await expect('end', 'over', 'results');
await click('Main menu'); await wait(1200); await click('Records'); await shot('12-records'); await click('Back'); await wait(900);
await click("Today's sky"); await wait(7000); await expect("today's sky", 'play', null);
await pause(); await click('Main menu'); await wait(1500);
await click('New run'); await shot('13-asks-first', 300); await expect('a new run over an old one asks first', 'title', 'title');
await click('Give up'); await wait(1500); await expect('new run', 'play', null);
await browser.close();
console.log(problems.size ? `console:\n  ${[...problems].join('\n  ')}` : 'no console errors');
console.log(failed.length ? `FAILED\n  ${failed.join('\n  ')}` : 'all steps ended where they should');
process.exit(failed.length ? 1 : 0);
