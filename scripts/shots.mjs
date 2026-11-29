// Headless screenshots of the world and gameplay. Needs `npm run dev` running.
// Usage: node scripts/shots.mjs [outdir]
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const OUT = process.argv[2] ?? 'shots';
const URL = process.env.URL ?? 'http://localhost:5184/';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/chromium', headless: true,
  args: ['--no-sandbox', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist', '--window-size=1600,900'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 900 });
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[browser]', m.text()); });
page.on('pageerror', e => console.log('[page error]', e.message));
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__gale, { timeout: 20000 });
await new Promise(r => setTimeout(r, 1500));

async function snap(name) {
  const t0 = Date.now();
  const url = await page.evaluate(() => window.__gale.capture());
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
  console.log('saved', name, `${Date.now() - t0}ms`);
}

const steps = JSON.parse(process.env.STEPS ?? '["title","world","play","boss"]');
if (steps.includes('title')) await snap('title');
if (steps.includes('world')) {
  for (const z of [200, 520, 960, 1400, 2060, 2400, 2860, 3400]) {
    await page.evaluate(z => { const g = window.__gale.game; g.state = 'play'; g.flyT = (z) / 22; g.paused = true; }, z);
    await snap(`world_${z}`);
  }
  await page.evaluate(() => { const g = window.__gale.game; g.paused = false; g.toTitle(); });
}
if (steps.includes('play')) {
  await page.evaluate(() => { window.__gale.start(); window.__gale.advance(60 * 11, { moveX: 0.2 }); });
  await snap('play_11s');
  await page.evaluate(() => { window.__gale.advance(60 * 17); });
  await snap('play_28s');
  await page.evaluate(() => { window.__gale.game.power = 4; window.__gale.advance(60 * 13, { focus: true }); });
  await snap('play_41s');
}
if (steps.includes('boss')) {
  await page.evaluate(() => {
    const G = window.__gale; G.start(); const g = G.game;
    g.flyT = 3400 / 22; g.stageT = 200; g.scriptIdx = 9999; g.lives = 9; g.power = 4;
    G.spawnArk(); G.advance(60 * 9);
  });
  await snap('boss_p1');
  await page.evaluate(() => {
    const G = window.__gale; const g = G.game;
    for (const e of g.enemies) if (e.kind === 'turret') g.killEnemy(e);
    G.advance(60 * 6);
  });
  await snap('boss_p2');
}
await browser.close();
