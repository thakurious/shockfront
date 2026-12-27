// Walks through every screen of the corridor run (classic.html) with real clicks and keys, and saves a screenshot of each.
// node scripts/tour-classic.mjs <url> <outdir> [width x height]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [base = 'http://localhost:5173/classic.html', out = 'shots', size = '1536x940'] = process.argv.slice(2);
const [width, height] = size.split('x').map(Number);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width, height } });
const problems = [], failed = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => problems.push(e.message));
const state = () => page.evaluate(() => ({ mode: window.shockfront.mode, screen: window.shockfront.screen, ms: +window.shockfront.stats.ms.toFixed(1) }));
const shot = async (name, wait = 900) => { await page.waitForTimeout(wait); await page.screenshot({ path: `${out}/${name}.png` }); console.log(name, JSON.stringify(await state())); };
const expect = async (what, mode, screen) => { const s = await state(); if (s.mode !== mode || s.screen !== screen) failed.push(`${what}: wanted ${mode}/${screen}, got ${s.mode}/${s.screen}`); };
const click = (name) => page.locator('.screen:not([hidden]):not([inert]) button', { hasText: name }).first().click();

const url = new URL(base);
url.searchParams.set('seed', '5');
await page.goto(url.href);
await page.waitForFunction(() => window.shockfront?.stats.frames > 5, null, { timeout: 60000 });
await shot('01-title', 1500);
await click('Settings'); await shot('02-front-crossing', 260);
await shot('03-settings-controls'); await expect('open settings', 'title', 'settings');
for (const [i, t] of ['Graphics', 'Sound', 'Interface'].entries()) { await page.getByRole('tab', { name: t }).click(); await shot(`0${4 + i}-settings-${t.toLowerCase()}`, 300); }
await page.keyboard.press('Escape'); await page.waitForTimeout(900); await expect('Esc from settings', 'title', 'title');
await click('Flight manual'); await shot('07-manual');
await click('Back'); await page.waitForTimeout(900);
await click('Records'); await shot('08-records-empty');
await page.keyboard.press('Enter'); await page.waitForTimeout(900); await expect('Enter on Back', 'title', 'title');

await click('Launch'); await shot('09-first-contact', 2300); await expect('launch', 'play', null);
await page.keyboard.down('KeyW'); await page.waitForTimeout(1500); await page.keyboard.up('KeyW');
await page.evaluate(() => document.exitPointerLock()); await shot('10-pause', 700); await expect('losing the mouse pauses', 'pause', 'pause');
await click('Settings'); await page.waitForTimeout(900); await page.keyboard.press('Escape'); await page.waitForTimeout(900); await expect('back to pause', 'pause', 'pause');
await page.waitForTimeout(1200); await click('Resume'); await page.waitForTimeout(600); await expect('resume', 'play', null);
// Fill the drive and fly through the middle ring under our own power.
await page.evaluate(() => { const w = window.shockfront.world, p = w.player, ring = w.gates[1].pos; w.enemies = []; w.rest = 1e9; w.charge(9); p.pos.set(ring.x, ring.y, ring.z + 90); p.yaw = p.pitch = 0; p.vel.set(0, 0, -40); });
await shot('10b-rings-open', 250);
await page.keyboard.down('KeyW'); await page.waitForFunction(() => window.shockfront.world.sector === 2, null, { timeout: 8000 }).catch(() => failed.push('flying through a ring did not jump')); await page.keyboard.up('KeyW');
await shot('10c-next-sector', 700);
await page.evaluate(() => { const w = window.shockfront.world, p = w.player; for (let i = 0; i < 8; i++) { p.grace = 0; w.hurtPlayer(200, w.enemies[0]?.pos ?? p.pos, 'rail'); } });
await shot('11-dying', 700);
await shot('12-results-counting', 2100);
await shot('13-results', 1600); await expect('death', 'over', 'results');
const t0 = Date.now(); await page.keyboard.press('Enter'); await page.waitForFunction(() => window.shockfront.mode === 'play'); console.log(`restart took ${Date.now() - t0} ms`);
await page.waitForTimeout(900); await expect('fly again', 'play', null);
await browser.close();
console.log(problems.length ? `console:\n  ${[...new Set(problems)].join('\n  ')}` : 'no console errors');
console.log(failed.length ? `FAILED\n  ${failed.join('\n  ')}` : 'all steps ended where they should');
process.exit(failed.length ? 1 : 0);
