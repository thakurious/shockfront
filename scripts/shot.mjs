// Screenshots of the running game: node scripts/shot.mjs <url> <outdir> <seconds,seconds,...> [js to run in the page first]
import { chromium } from 'playwright-core';

const [url, out, times = '3', script = ''] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1536, height: 940 } });
page.on('console', (m) => { if (m.type() !== 'debug') console.log(`[${m.type()}] ${m.text().slice(0, 600)}`); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url);
await page.waitForFunction(() => window.shockfront && window.shockfront.stats.frames > 5, null, { timeout: 60000 });
if (script) await page.evaluate(script);
let at = 0;
for (const t of times.split(',').map(Number)) {
  await page.waitForTimeout((t - at) * 1000);
  at = t;
  await page.screenshot({ path: `${out}/shot-${t}.png` });
  console.log(t, JSON.stringify(await page.evaluate(() => {
    const s = window.shockfront, w = s.world;
    return { webgpu: s.webgpu, mode: s.mode, ms: +s.stats.ms.toFixed(1), pr: s.pixelRatio, wave: w.wave, score: w.score, enemies: w.enemies.length, slots: w.player.slots.map((x) => x?.kind), tether: w.tether.mode };
  })));
}
await browser.close();
