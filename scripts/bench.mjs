// GPU frame-time probe at 1080p over a few biomes and world scales. Needs `npm run dev`.
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true,
  args: ['--no-sandbox', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan'] });
const page = await browser.newPage();
await page.setViewport({ width: 1920, height: 1080 });
page.on('pageerror', e => console.log('[page error]', e.message));
await page.goto((process.env.URL ?? 'http://localhost:5184/') + '?scale=1', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__gale);
const r = await page.evaluate(async () => {
  const G = window.__gale; G.start();
  const out = {};
  for (const z of [200, 1000, 1700, 2800, 3400]) {
    G.game.flyT = z / 22; G.game.paused = true;
    const row = [];
    for (const sc of [1.0, 0.75, 0.5]) { G.renderer.worldScale = sc; row.push((await G.bench(15)).toFixed(1)); }
    out[z] = row.join(' / ');
  }
  return out;
});
console.log('ms per frame at world scale 1 / 0.75 / 0.5 (1920x1080 canvas)');
for (const [k, v] of Object.entries(r)) console.log(`z=${k}`.padEnd(8), v);
await browser.close();
