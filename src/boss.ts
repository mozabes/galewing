// The Ark Halcyon — stage 1 boss. A great white sky-ship rising out of the sea
// of clouds. Phase 1: four turrets while the hull is armored. Phase 2: the
// heart opens and blooms spirals. Phase 3 (below 40%): a curling tempest.

import { FH, STEP, TILT } from './config.js';
import { BUL, type Enemy, type Game } from './game.js';

// Turret mounts in the Ark's model frame (nose = +y) and their deck height.
const S = 21 / 16; // model scale (see baseRadius in actors.wgsl)
const MOUNTS: [number, number, number][] = [
  [-7.5 * S, -1.0 * S, 0.7 * S], [7.5 * S, -1.0 * S, 0.7 * S],
  [-2.6 * S, 8.2 * S, 1.9 * S], [2.6 * S, 8.2 * S, 1.9 * S],
];
const TIME_LIMIT = 150;

export function spawnArk(g: Game) {
  g.music('boss');
  g.message('ARK HALCYON', 'the sky-ship of the high winds', 3);
  const turrets: Enemy[] = [];
  const hull = g.spawn('boss', 0, FH + 40, (e, gg) => arkAI(e, gg, turrets), { shielded: true, owned: true });
  hull.data.hitDy = 4.7 * S;
  hull.r = 4.6;
  hull.data.bar = 1;
  hull.onDeath = arkDeath;
  g.setBoss(hull, 'ARK HALCYON');

  MOUNTS.forEach((m, i) => {
    const t = g.spawn('turret', 0, 0, (e, gg) => turretAI(e, gg, hull, m, i), { shielded: true, owned: true });
    t.data.lift = m[2];
    t.data.hitDy = m[2] * TILT;
    t.data.seed = i * 1.7;
    turrets.push(t);
  });
}

function turretAI(e: Enemy, g: Game, hull: Enemy, m: [number, number, number], i: number) {
  // Ark faces down (angle π): model (x, y) lands at screen (-x, -y).
  e.x = hull.x - m[0];
  e.y = hull.y - m[1];
  e.vx = hull.vx; e.vy = 0;
  const a = g.aim(e.x, e.y);
  let d = a - Math.PI / 2 - e.angle;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  e.angle += d * 0.08;
  if (hull.state !== 1 || e.shielded) return;
  e.timer += STEP;
  const period = i < 2 ? 1.5 : 1.9;
  if (e.timer > period + i * 0.13) {
    e.timer = 0;
    const fa = e.angle + Math.PI / 2;
    if (i < 2) {
      for (let k = 0; k < 3; k++) g.after(k * 0.09, () => !e.dead && g.fan(e.x, e.y, fa, 3, 0.18, 28, 1, BUL.orange, 1.7));
    } else {
      g.fan(e.x, e.y, fa, 7, 1.1, 20, 0, BUL.pink, 1.8);
    }
  }
}

function arkAI(e: Enemy, g: Game, turrets: Enemy[]) {
  e.timer += STEP;
  const T = e.timer;
  const frame = Math.round(T / STEP);
  const core = { x: e.x, y: e.y + 4.7 * S };
  e.data.seed = 0;

  if (e.t > TIME_LIMIT && e.state < 4) {
    // the Ark rides off on the wind; no bonus
    e.state = 5; e.shielded = true;
    for (const t of turrets) t.dead = true;
    g.message('ESCAPED', 'the Ark is gone into the clouds', 3);
  }

  switch (e.state) {
    case 0: { // descent
      e.vy = (24 - e.y) * 0.8;
      if (e.y < 25) {
        e.state = 1; e.timer = 0;
        for (const t of turrets) t.shielded = false;
      }
      break;
    }
    case 1: { // turrets
      e.vy = 0;
      e.vx = Math.sin(e.t * 0.35) * 5;
      if (frame % 160 === 80) g.ring(core.x, core.y, 26, 12, T, 0, BUL.violet, 1.9);
      const alive = turrets.filter(t => !t.dead);
      const hp = alive.reduce((s, t) => s + t.hp, 0);
      const max = turrets.reduce((s, t) => s + t.maxHp, 0);
      e.data.bar = hp / max;
      if (alive.length === 0 || T > 45) {
        for (const t of alive) g.killEnemy(t);
        e.state = 2; e.timer = 0;
        g.clearBullets(true);
        g.message('', 'its heart is open!', 1.6);
        g.rumble(0.6, 0.6, 400);
      }
      break;
    }
    case 2: { // opening
      e.p3 = Math.min(1, T / 1.2);
      e.data.bar = Math.min(1, T / 1.2);
      if (T > 1.4) { e.state = 3; e.timer = 0; e.shielded = false; e.hp = e.maxHp; }
      break;
    }
    case 3: { // bloom, then tempest
      e.p3 = 1;
      e.vx = Math.sin(e.t * 0.5) * 7;
      e.data.bar = e.hp / e.maxHp;
      const angry = e.hp < e.maxHp * 0.4;
      if (!angry) {
        const dir = Math.floor(T / 4) % 2 === 0 ? 1 : -1;
        if (frame % 5 === 0) for (let k = 0; k < 5; k++) g.fire(core.x, core.y, dir * T * 1.3 + (k * Math.PI * 2) / 5, 16, 1, BUL.violet, 1.7);
        if (frame % 120 === 60) g.fan(core.x, core.y, g.aim(core.x, core.y), 9, 1.2, 25, 0, BUL.pink, 1.9);
      } else {
        if (!e.data.angry) { e.data.angry = 1; g.clearBullets(true); g.message('', 'the tempest rises', 1.4); g.rumble(0.8, 0.5, 400); }
        if (frame % 34 === 0) {
          g.ring(core.x, core.y, 22, 15, T * 0.9, 0, BUL.blue, 1.8, { turn: 0.45 });
          g.ring(core.x, core.y, 22, 15, -T * 0.9, 0, BUL.violet, 1.8, { turn: -0.45 });
        }
        if (frame % 70 === 35) for (let k = 0; k < 5; k++) g.after(k * 0.06, () => !e.dead && g.fire(core.x, core.y, g.aim(core.x, core.y), 34, 1, BUL.orange, 1.7));
      }
      break;
    }
    case 4: { // dying: chain blasts drifting down
      e.vx *= 0.95;
      e.vy = -2;
      e.flash = (frame % 8) < 4 ? 0.5 : 0;
      if (frame % 7 === 0) g.explode(e.x + (Math.random() - 0.5) * 28, e.y + (Math.random() - 0.5) * 26, 1.4 + Math.random());
      if (frame % 20 === 0) g.rumble(0.5, 0.8, 120);
      if (T > 3.2) {
        e.dead = true;
        for (let k = 0; k < 6; k++) g.explode(e.x + (Math.random() - 0.5) * 14, e.y + (Math.random() - 0.5) * 14, 3);
        g.flash = 1; g.shake = 1.4;
        g.rumble(1, 1, 900);
        g.setBoss(null);
        g.after(3.5, () => g.stageClear(500_000 + g.lives * 100_000 + g.bombs * 50_000));
      }
      break;
    }
    case 5: { // escaping
      e.vy += 10 * STEP;
      if (e.y > FH + 40) { e.dead = true; g.setBoss(null); g.after(1.5, () => g.stageClear(0, true)); }
      break;
    }
  }
}

/** Called by Game.killEnemy through onDeath: the hull doesn't die at once, it burns. */
export function arkDeath(e: Enemy, g: Game) {
  e.dead = false;
  e.state = 4; e.timer = 0; e.shielded = true;
  g.clearBullets(true);
  g.slowMo(1.2);
  g.score += 200_000;
}
