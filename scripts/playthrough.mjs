// Headless full-stage run with a simple autopilot, to catch runtime errors and
// check the stage reaches the boss and the clear screen.
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/chromium', headless: true,
  args: ['--no-sandbox', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--window-size=1280,720'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 });
let errors = 0;
page.on('console', m => { if (m.type() === 'error') { errors++; console.log('[browser]', m.text()); } });
page.on('pageerror', e => { errors++; console.log('[page error]', e.message); });
await page.goto(process.env.URL ?? 'http://localhost:5184/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__gale);
await page.evaluate(() => window.__gale.start());
for (let chunk = 0; chunk < 60; chunk++) {
  const r = await page.evaluate(() => {
    const G = window.__gale, g = G.game;
    g.lives = Math.max(g.lives, 5);
    for (let i = 0; i < 600 && g.state === 'play'; i++) {
      const tgt = g.boss ? g.boss.x : (g.enemies[0]?.x ?? 0);
      const dx = tgt - g.player.x;
      G.advance(1, { moveX: Math.max(-1, Math.min(1, dx * 0.2)), moveY: g.player.y > -30 ? -1 : 0, bomb: g.bullets.length > 220 && g.bombs > 0 && Math.random() < 0.01 });
    }
    return { t: g.stageT.toFixed(1), state: g.state, score: g.score, lives: g.lives, power: g.power, en: g.enemies.length, bul: g.bullets.length, boss: g.boss ? `${g.bossName} st${g.boss.state} bar${(g.boss.data.bar ?? 0).toFixed(2)}` : '-' };
  });
  console.log(JSON.stringify(r));
  if (r.state !== 'play') break;
}
console.log('errors:', errors);
await browser.close();
