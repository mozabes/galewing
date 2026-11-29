// Stage 1 — Windward Vale. A timeline of spawn events keyed on stage seconds.
// The world under it is keyed on distance flown (SCROLL × seconds), so the
// script lines up with the biomes in world.wgsl:
//   0–20s open sea · 20–30s coast · 30–75s meadows & village · 75–120s forest
//   & river · 120–140s terraced highlands · 140s+ sea of clouds, the Ark.

import { FW, FH, STEP } from './config.js';
import { BUL, type Enemy, type Game } from './game.js';
import { spawnArk } from './boss.js';

export interface StageEvent { t: number; run: (g: Game) => void }
type AI = (e: Enemy, g: Game) => void;

const TOP = FH + 5;

function turnToward(e: Enemy, target: number, k = 0.15) {
  let d = target - e.angle;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  e.angle += d * k;
}
function faceVelocity(e: Enemy) {
  if (Math.abs(e.vx) + Math.abs(e.vy) > 0.5) turnToward(e, Math.atan2(e.vy, e.vx) - Math.PI / 2);
  e.bank += (-e.vx * 0.025 - e.bank) * 0.1;
}
function onScreen(e: Enemy, margin = 2) { return Math.abs(e.x) < FW - margin && Math.abs(e.y) < FH - margin; }

// ─── Behaviors ────────────────────────────────────────────────

/** Puffer sinking down the screen on a sine, one aimed shot along the way. */
function swoop(x0: number, vy: number, amp: number, freq: number, phase: number, shootAt = -1): AI {
  return (e, g) => {
    e.vy = vy;
    e.vx = amp * freq * Math.cos(e.t * freq + phase);
    if (e.t < STEP * 1.5) e.x = x0 + amp * Math.sin(phase);
    faceVelocity(e);
    if (shootAt >= 0 && e.state === 0 && e.t > shootAt && onScreen(e, 6) && e.y > -10) {
      e.state = 1;
      g.fire(e.x, e.y, g.aim(e.x, e.y), 22, 0, BUL.orange, 1.6);
    }
  };
}

/** Constant-speed arc: enter heading a0, steer at `turn` rad/s. */
function arc(speed: number, a0: number, turn: number, shootAt = -1): AI {
  return (e, g) => {
    const a = a0 + turn * Math.min(e.t, 3.2);
    e.vx = Math.cos(a) * speed; e.vy = Math.sin(a) * speed;
    faceVelocity(e);
    if (shootAt >= 0 && e.state === 0 && e.t > shootAt && onScreen(e, 4)) {
      e.state = 1;
      g.fan(e.x, e.y, g.aim(e.x, e.y), 2, 0.25, 20, 0, BUL.pink, 1.5);
    }
  };
}

/** Kite: dive in, brake, two aimed fans, peel off. */
function dive(stopY: number, ways = 3): AI {
  return (e, g) => {
    if (e.state === 0) {
      e.vy = -42; e.vx = 0;
      if (e.y < stopY) { e.state = 1; e.timer = 0; }
    } else if (e.state === 1) {
      e.vy *= 0.9;
      e.timer += STEP;
      turnToward(e, g.aim(e.x, e.y) - Math.PI / 2, 0.12);
      if (Math.abs(e.timer - 0.35) < STEP / 2 || Math.abs(e.timer - 0.95) < STEP / 2) {
        g.fan(e.x, e.y, g.aim(e.x, e.y), ways, 0.5, 27, 1, BUL.orange, 1.7);
      }
      if (e.timer > 1.5) e.state = 2;
    } else {
      e.vx += Math.sign(e.x || 1) * 90 * STEP;
      e.vy += 30 * STEP;
      faceVelocity(e);
    }
  };
}

/** Beetle: lumbers down, spits five-way rice bursts. */
function lumber(vy: number, every = 1.4): AI {
  return (e, g) => {
    e.vy = vy;
    e.vx = Math.sin(e.t * 0.8) * 3;
    turnToward(e, g.aim(e.x, e.y) - Math.PI / 2, 0.04);
    e.timer += STEP;
    if (e.timer > every && onScreen(e, 3) && e.y > -15) {
      e.timer = 0;
      const a = g.aim(e.x, e.y);
      g.fan(e.x, e.y, a, 5, 0.9, 19, 1, BUL.lime, 1.8);
      g.after(0.12, () => !e.dead && g.fan(e.x, e.y, a, 4, 0.7, 23, 1, BUL.lime, 1.8));
    }
  };
}

/** Gunship: drift in, hold station, alternate rotating rings with aimed streams, leave. */
function station(holdY: number, stay = 14, mid = false): AI {
  return (e, g) => {
    e.timer += STEP;
    if (e.state === 0) {
      e.vy = (holdY - e.y) * 1.2;
      e.vx = 0;
      if (Math.abs(e.y - holdY) < 0.5) { e.state = 1; e.timer = 0; }
    } else if (e.state === 1) {
      e.vy = 0;
      e.vx = Math.cos(e.t * 0.5) * (mid ? 6 : 3);
      const T = e.timer;
      const frame = Math.round(T / STEP);
      if (mid) {
        // three-armed spiral with aimed fans layered on top
        if (frame % 4 === 0) for (let k = 0; k < 3; k++) g.fire(e.x, e.y - 3, T * 2.1 + (k * Math.PI * 2) / 3, 17, 1, BUL.violet, 1.7);
        if (frame % 90 === 45) g.fan(e.x, e.y - 3, g.aim(e.x, e.y), 7, 1.0, 24, 0, BUL.pink, 1.8);
        if (frame % 150 === 0) g.ring(e.x, e.y, 28, 13, T, 0, BUL.blue, 2.0);
      } else {
        if (frame % 66 === 0) g.ring(e.x, e.y, 20, 14, T * 0.7, 0, BUL.violet, 1.8);
        if (frame % 66 === 33) for (let k = 0; k < 4; k++) g.after(k * 0.08, () => !e.dead && g.fire(e.x, e.y - 2, g.aim(e.x, e.y), 30, 1, BUL.pink, 1.6));
      }
      if (T > stay) e.state = 2;
    } else {
      e.vy += 6 * STEP;
      e.owned = false;
    }
  };
}

// ─── Formations ───────────────────────────────────────────────

function vee(g: Game, x: number, n: number, shoot = true) {
  for (let i = 0; i < n; i++) {
    const off = (i - (n - 1) / 2) * 4;
    g.spawn('puffer', x + off, TOP + Math.abs(off) * 0.9, swoop(x + off, -20, 3, 2.2, i, shoot && i % 2 === 0 ? 0.8 + i * 0.1 : -1));
  }
}

function column(g: Game, x: number, n: number, gap: number, shoot = true) {
  for (let i = 0; i < n; i++) {
    g.after(i * gap, () => g.spawn('puffer', x, TOP, swoop(x, -24, 8, 1.6, 0, shoot && i % 3 === 1 ? 1.2 : -1)));
  }
}

function sweep(g: Game, fromLeft: boolean, n: number, y = 32, shoot = true) {
  for (let i = 0; i < n; i++) {
    g.after(i * 0.28, () => {
      const x = fromLeft ? -FW - 4 : FW + 4;
      g.spawn('puffer', x, y, arc(30, fromLeft ? -0.15 : Math.PI + 0.15, fromLeft ? -0.75 : 0.75, shoot && i % 2 === 0 ? 1.0 : -1));
    });
  }
}

function kites(g: Game, xs: number[], gap = 0.35, stopY = 22, ways = 3) {
  xs.forEach((x, i) => g.after(i * gap, () => g.spawn('kite', x, TOP, dive(stopY - (i % 2) * 6, ways))));
}

function beetle(g: Game, x: number, vy = -6) { g.spawn('beetle', x, TOP + 2, lumber(vy)); }

function gunship(g: Game, x: number, holdY: number, drops: Enemy['drops'] = { P: 1 }) {
  g.spawn('gunship', x, TOP + 8, station(holdY), { drops, owned: true });
}

function rainOfKites(g: Game, n: number, span: number) {
  for (let i = 0; i < n; i++) {
    const x = ((i * 0.618) % 1) * (FW * 1.6) - FW * 0.8;
    g.after((i * span) / n, () => g.spawn('kite', x, TOP, dive(rnd(14, 28), 3)));
  }
}

let seed = 1;
function rnd(a: number, b: number) { seed = (seed * 16807) % 2147483647; return a + (seed / 2147483647) * (b - a); }

// ─── Timeline ─────────────────────────────────────────────────

const E: StageEvent[] = [];
const at = (t: number, run: (g: Game) => void) => E.push({ t, run });

at(0.6, g => { seed = 1; g.message('STAGE 1', 'Windward Vale', 3); });
at(3, g => vee(g, -15, 5));
at(6, g => vee(g, 15, 5));
at(9.5, g => { column(g, -24, 6, 0.32); column(g, 24, 6, 0.32); });
at(13.5, g => sweep(g, true, 8));
at(16.5, g => sweep(g, false, 8));
at(19.5, g => kites(g, [-18, 18]));
at(22.5, g => kites(g, [-28, 0, 28], 0.3));
at(26, g => gunship(g, 0, 26, { P: 1 }));
at(33, g => { vee(g, -20, 5); vee(g, 20, 5); });
at(36, g => kites(g, [-10, 10]));
at(39, g => { beetle(g, -20); beetle(g, 20); });
at(45, g => { sweep(g, true, 7, 36); sweep(g, false, 7, 24); });
at(49, g => kites(g, [-30, -10, 10, 30], 0.4));
at(53, g => { gunship(g, -18, 28, { P: 1 }); gunship(g, 18, 20, { B: 1 }); });
at(63, g => { column(g, -30, 8, 0.28); column(g, 30, 8, 0.28); beetle(g, 0, -5); });
at(70, g => rainOfKites(g, 9, 5));
at(77, g => g.message('', 'something large on the wind…', 2));
at(79, g => {
  const e = g.spawn('gunship', 0, TOP + 12, station(24, 26, true), { scale: 1.6, hpMul: 2.6, drops: { P: 2, B: 1 }, owned: true });
  g.setBoss(e, 'THISTLEDOWN');
  e.onDeath = (_, gg) => { gg.setBoss(null); gg.clearBullets(true); };
});
at(106, g => { if (g.boss && g.boss.kind === 'gunship') g.boss.state = 2; g.setBoss(null); });
at(108, g => { sweep(g, true, 9, 34); vee(g, 18, 5); });
at(112, g => { beetle(g, -24); beetle(g, 24); });
at(115, g => kites(g, [-25, -8, 8, 25], 0.3, 20, 5));
at(119, g => { gunship(g, -20, 26, { P: 1 }); gunship(g, 20, 26, { B: 1 }); column(g, 0, 8, 0.3, false); });
at(127, g => { beetle(g, -28, -7); beetle(g, 0, -5); beetle(g, 28, -7); });
at(129, g => rainOfKites(g, 10, 5));
at(135, g => { sweep(g, true, 10, 38); sweep(g, false, 10, 30); });
at(138, g => gunship(g, 0, 28, { P: 1, B: 1 }));
at(147, g => { g.warning(true); g.music(null); });
at(152, g => { g.warning(false); spawnArk(g); });

export const STAGE: readonly StageEvent[] = E;
