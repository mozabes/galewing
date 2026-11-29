// Core simulation, fixed 60 Hz. Owns the player, bullets, enemies, items and
// effects, and writes them into the instance batch in draw order. The stage
// script (level.ts) and the boss (boss.ts) drive enemies through the small API
// at the bottom of this class.

import { FW, FH, STEP, SCROLL, SHADOW_DIR, TILT, clamp, rand } from './config.js';
import { Batch, K, type RGB } from './batch.js';
import type { Audio } from './audio.js';
import type { Controls } from './input.js';
import { STAGE, type StageEvent } from './level.js';
import { loadBest, saveBest } from './settings.js';

export type State = 'title' | 'play' | 'over' | 'clear';

export const BUL = {
  pink: [1.0, 0.32, 0.58] as RGB,
  orange: [1.0, 0.56, 0.16] as RGB,
  violet: [0.64, 0.38, 1.0] as RGB,
  blue: [0.25, 0.64, 1.0] as RGB,
  lime: [0.70, 0.95, 0.25] as RGB,
};

export interface Bullet {
  x: number; y: number; vx: number; vy: number;
  size: number; style: number; color: RGB;
  t: number; accel: number; maxV: number; turn: number; grazed: boolean; dead: boolean;
}

interface Shot { x: number; y: number; vx: number; vy: number; dmg: number; size: number; dead: boolean }

export type EnemyKind = 'puffer' | 'kite' | 'beetle' | 'gunship' | 'turret' | 'boss';

interface KindDef { model: number; hp: number; r: number; size: number; score: number; seeds: number; alt: number; color: RGB; color2: RGB }

export const KINDS: Record<EnemyKind, KindDef> = {
  puffer: { model: K.puffer, hp: 4, r: 1.8, size: 2.5, score: 100, seeds: 1, alt: 5, color: [0.96, 0.58, 0.26], color2: [0.98, 0.92, 0.76] },
  kite: { model: K.kite, hp: 12, r: 2.2, size: 3.3, score: 300, seeds: 2, alt: 7, color: [0.78, 0.22, 0.26], color2: [0.98, 0.92, 0.80] },
  beetle: { model: K.beetle, hp: 55, r: 3.2, size: 4.2, score: 900, seeds: 5, alt: 6, color: [0.30, 0.54, 0.64], color2: [0.94, 0.78, 0.36] },
  gunship: { model: K.gunship, hp: 150, r: 5.4, size: 8.0, score: 2500, seeds: 10, alt: 10, color: [0.96, 0.91, 0.80], color2: [0.86, 0.36, 0.28] },
  turret: { model: K.turret, hp: 200, r: 2.5, size: 2.9, score: 6000, seeds: 6, alt: 0, color: [0.84, 0.40, 0.28], color2: [0.9, 0.8, 0.5] },
  boss: { model: K.boss, hp: 2200, r: 4.5, size: 21, score: 0, seeds: 0, alt: 16, color: [0.96, 0.94, 0.88], color2: [0.80, 0.44, 0.30] },
};

export interface Enemy {
  kind: EnemyKind; def: KindDef;
  x: number; y: number; vx: number; vy: number;
  angle: number; bank: number; hp: number; maxHp: number;
  r: number; size: number; scale: number;
  t: number; timer: number; state: number; flash: number;
  dead: boolean; entered: boolean;
  /** Can't be damaged (shots spark off). */
  shielded: boolean;
  /** Drawn and collided, but culled by its owner rather than by leaving the screen. */
  owned: boolean;
  drops: { P?: number; B?: number };
  p3: number;
  ai: (e: Enemy, g: Game) => void;
  onDeath?: (e: Enemy, g: Game) => void;
  data: Record<string, number>;
}

interface Puff { x: number; y: number; vx: number; vy: number; r: number; grow: number; life: number; max: number; lit: RGB; dark: RGB; seed: number; drag: number }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: RGB; kind: number }
interface Item { x: number; y: number; vx: number; vy: number; kind: 0 | 1 | 2; t: number; magnet: boolean }
interface Gale { x: number; y: number; t: number }

const PLAYER_COLOR: RGB = [0.28, 0.66, 0.70];
const PLAYER_COLOR2: RGB = [0.95, 0.72, 0.30];
const SHOT_COLOR: RGB = [0.82, 1.0, 0.92];
const FIRE_LIT: RGB = [1.0, 0.92, 0.55];
const FIRE_DARK: RGB = [1.0, 0.45, 0.2];
const SMOKE_LIT: RGB = [0.97, 0.95, 0.92];
const SMOKE_DARK: RGB = [0.62, 0.64, 0.78];
const WHITE: RGB = [1, 1, 1];
const EXTENDS = [300_000, 800_000, 1_500_000];

export interface GameEvents {
  message(text: string, sub?: string, dur?: number): void;
  warning(on: boolean): void;
  over(): void;
  clear(stats: { score: number; bonus: number; lives: number; bombs: number; graze: number; escaped: boolean }): void;
  rumble(strong: number, weak: number, ms: number): void;
}

export class Game {
  state: State = 'title';
  paused = false;
  score = 0;
  shownScore = 0;
  best = loadBest();
  lives = 3;
  bombs = 3;
  power = 1;
  graze = 0;
  /** Seconds into the stage; drives the script and how far we've flown. */
  stageT = 0;
  /** Seconds the world has been scrolling (also runs on the title screen). */
  flyT = 0;
  realT = 0;

  player = { x: 0, y: -36, bank: 0, alive: true, invuln: 0, deadT: 0, fireT: 0, focus: false, hitT: 0, entering: 0 };
  enemies: Enemy[] = [];
  bullets: Bullet[] = [];
  private shots: Shot[] = [];
  private puffs: Puff[] = [];
  private sparks: Spark[] = [];
  private items: Item[] = [];
  private gales: Gale[] = [];
  private timers: { t: number; fn: () => void }[] = [];
  private script: StageEvent[] = [];
  private scriptIdx = 0;
  private nextExtend = 0;

  boss: Enemy | null = null;
  bossName = '';
  shake = 0;
  flash = 0;
  fade = 0;
  /** Slow-motion multiplier, for the boss's final blast. */
  private slow = 0;

  constructor(private audio: Audio, private events: GameEvents) {}

  // ─── Lifecycle ──────────────────────────────────────────────

  begin() {
    this.state = 'play';
    this.paused = false;
    this.score = 0; this.shownScore = 0;
    this.lives = 3; this.bombs = 3; this.power = 1; this.graze = 0;
    this.stageT = 0; this.flyT = 0;
    this.enemies = []; this.bullets = []; this.shots = []; this.items = []; this.gales = [];
    this.puffs = []; this.sparks = []; this.timers = [];
    this.boss = null;
    this.nextExtend = 0;
    this.script = [...STAGE].sort((a, b) => a.t - b.t);
    this.scriptIdx = 0;
    this.slow = 0; this.fade = 0;
    Object.assign(this.player, { x: 0, y: -60, bank: 0, alive: true, invuln: 3, deadT: 0, fireT: 0, hitT: 0, entering: 1.2 });
    this.audio.play('stage');
    this.events.warning(false);
  }

  toTitle() {
    this.state = 'title';
    this.paused = false;
    this.enemies = []; this.bullets = []; this.shots = []; this.items = []; this.gales = [];
    this.timers = []; this.boss = null;
    this.flyT = 0;
    this.audio.play(null);
    this.events.warning(false);
  }

  /** Camera z (world units flown). */
  get worldZ() { return this.state === 'title' ? 900 + this.flyT * 9 : this.flyT * SCROLL; }

  // ─── Update ─────────────────────────────────────────────────

  step(c: Controls) {
    this.realT += STEP;
    this.flash = Math.max(0, this.flash - STEP * 3);
    this.shake = Math.max(0, this.shake - STEP * 2.5);
    if (this.state === 'title') { this.flyT += STEP; this.updateFx(STEP); return; }
    if (this.paused) return;

    const dt = this.slow > 0 ? STEP * 0.35 : STEP;
    if (this.slow > 0) this.slow -= STEP;
    this.flyT += dt;
    if (this.state === 'play') {
      this.stageT += dt;
      while (this.scriptIdx < this.script.length && this.script[this.scriptIdx].t <= this.stageT) {
        this.script[this.scriptIdx++].run(this);
      }
    }
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const tm = this.timers[i];
      tm.t -= dt;
      if (tm.t <= 0) { this.timers.splice(i, 1); tm.fn(); }
    }

    if (this.state === 'play') this.updatePlayer(dt, c);
    this.updateShots(dt);
    this.updateEnemies(dt);
    this.updateBullets(dt);
    this.updateItems(dt);
    this.updateGales(dt);
    this.updateFx(dt);

    // score ticker
    this.shownScore += Math.ceil((this.score - this.shownScore) * 0.2);
    if (this.score > this.best) this.best = this.score;
    if (this.nextExtend < EXTENDS.length && this.score >= EXTENDS[this.nextExtend]) {
      this.nextExtend++;
      this.lives++;
      this.audio.extend();
      this.events.message('EXTEND', 'one more wing', 1.6);
    }
  }

  private updatePlayer(dt: number, c: Controls) {
    const p = this.player;
    if (!p.alive) {
      p.deadT -= dt;
      if (p.deadT <= 0) {
        if (this.lives <= 0) { this.gameOver(); return; }
        this.lives--;
        Object.assign(p, { alive: true, x: 0, y: -60, invuln: 3.2, entering: 1.0, bank: 0 });
        this.bombs = Math.max(this.bombs, 3);
      }
      return;
    }
    p.invuln = Math.max(0, p.invuln - dt);
    if (p.hitT > 0) {
      // last-chance window: a bomb now cancels the hit
      p.hitT -= dt;
      if (c.bomb && this.bombs > 0) { p.hitT = 0; this.useBomb(); }
      else if (p.hitT <= 0) { this.killPlayer(); return; }
      return;
    }
    if (p.entering > 0) {
      p.entering -= dt;
      p.y += (-36 - p.y) * Math.min(1, dt * 4);
    } else {
      p.focus = c.focus;
      const speed = c.focus ? 19 : 42;
      p.x = clamp(p.x + c.moveX * speed * dt, -FW + 2, FW - 2);
      p.y = clamp(p.y + c.moveY * speed * dt, -FH + 3, FH - 4);
      p.bank += (-c.moveX * 0.55 - p.bank) * Math.min(1, dt * 10);
      if (c.bomb && this.bombs > 0) this.useBomb();
    }
    p.fireT -= dt;
    if (c.shoot && p.fireT <= 0 && p.entering <= 0) {
      p.fireT = 4 / 60;
      this.firePlayer();
    }
  }

  private firePlayer() {
    const p = this.player;
    const f = p.focus;
    const V = 150;
    const add = (dx: number, ang: number, dmg = 1, size = 1.3) => {
      const a = Math.PI / 2 + ang;
      this.shots.push({ x: p.x + dx, y: p.y + 2.2, vx: Math.cos(a) * V, vy: Math.sin(a) * V, dmg, size, dead: false });
    };
    add(-0.7, 0); add(0.7, 0);
    if (this.power >= 2) { const s = f ? 0.0 : 0.09; add(-1.6, s); add(1.6, -s); }
    if (this.power >= 3) { const s = f ? 0.03 : 0.22; add(-2.4, s, 0.9); add(2.4, -s, 0.9); }
    if (this.power >= 4) {
      for (const o of this.options()) {
        this.shots.push({ x: o[0], y: o[1] + 1, vx: 0, vy: V, dmg: 0.8, size: 1.0, dead: false });
      }
    }
    this.audio.shot();
  }

  /** Power-4 wind spirits orbiting the player. */
  options(): [number, number][] {
    const p = this.player;
    const f = p.focus;
    const w = Math.sin(this.realT * 3) * 0.6;
    return [[p.x - (f ? 3 : 6) , p.y + (f ? 2 : -0.5) + w], [p.x + (f ? 3 : 6), p.y + (f ? 2 : -0.5) - w]];
  }

  private useBomb() {
    const p = this.player;
    this.bombs--;
    p.invuln = Math.max(p.invuln, 3.0);
    this.gales.push({ x: p.x, y: p.y, t: 0 });
    this.flash = 0.6;
    this.shake = 0.8;
    this.audio.gale();
    this.events.rumble(0.7, 0.9, 500);
    for (const it of this.items) it.magnet = true;
  }

  private hitPlayer() {
    const p = this.player;
    if (!p.alive || p.invuln > 0 || p.hitT > 0 || p.entering > 0) return;
    p.hitT = 8 / 60;
  }

  private killPlayer() {
    const p = this.player;
    p.alive = false;
    p.deadT = 1.6;
    this.explode(p.x, p.y, 2.2);
    this.audio.death();
    this.events.rumble(1, 1, 600);
    this.flash = 0.5;
    this.shake = 1;
    // courtesy: wipe bullets, scatter the power we lose
    for (const b of this.bullets) { b.dead = true; this.sparkle(b.x, b.y); }
    if (this.power > 1) {
      this.power--;
      this.dropItem(p.x, p.y + 6, 0);
    }
  }

  private gameOver() {
    this.state = 'over';
    saveBest(this.best);
    this.audio.play(null);
    this.events.over();
  }

  stageClear(bonus: number, escaped = false) {
    this.score += bonus;
    this.state = 'clear';
    saveBest(Math.max(this.best, this.score));
    this.audio.play('clear');
    this.events.clear({ score: this.score, bonus, lives: this.lives, bombs: this.bombs, graze: this.graze, escaped });
  }

  private updateShots(dt: number) {
    for (const s of this.shots) {
      s.x += s.vx * dt; s.y += s.vy * dt;
      if (s.y > FH + 4 || Math.abs(s.x) > FW + 4) { s.dead = true; continue; }
      for (const e of this.enemies) {
        if (e.dead || !e.entered) continue;
        const dx = s.x - e.x, dy = s.y - e.y - (e.data.hitDy ?? 0), rr = e.r + 0.8;
        if (dx * dx + dy * dy > rr * rr) continue;
        s.dead = true;
        if (e.shielded) { this.audio.tink(); this.spark(s.x, s.y, WHITE, 1, 0.5); break; }
        this.damage(e, s.dmg);
        this.score += 10;
        if (Math.random() < 0.3) this.spark(s.x, s.y, SHOT_COLOR, 1, 0.6);
        break;
      }
    }
    this.shots = this.shots.filter(s => !s.dead);
  }

  damage(e: Enemy, dmg: number) {
    if (e.dead || e.shielded) return;
    e.hp -= dmg;
    e.flash = 1;
    this.audio.hit();
    if (e.hp <= 0) this.killEnemy(e);
  }

  killEnemy(e: Enemy) {
    if (e.dead) return;
    e.dead = true;
    this.score += e.def.score;
    const big = e.def.size * e.scale;
    this.explode(e.x, e.y, Math.min(3, big / 2));
    for (let i = 0; i < e.def.seeds * e.scale; i++) this.dropItem(e.x + rand(-1, 1) * big * 0.4, e.y + rand(-1, 1) * big * 0.4, 2);
    if (e.drops.P) for (let i = 0; i < e.drops.P; i++) this.dropItem(e.x + i * 2, e.y, 0);
    if (e.drops.B) this.dropItem(e.x, e.y + 1, 1);
    if (big > 4) { this.shake = Math.max(this.shake, 0.5); this.events.rumble(0.5, 0.4, 250); }
    e.onDeath?.(e, this);
  }

  private updateEnemies(dt: number) {
    const p = this.player;
    for (const e of this.enemies) {
      if (e.dead) continue;
      e.t += dt;
      e.flash = Math.max(0, e.flash - dt * 8);
      e.ai(e, this);
      e.x += e.vx * dt; e.y += e.vy * dt;
      const m = e.r + 2;
      const inside = Math.abs(e.x) < FW + m * 0.2 && Math.abs(e.y) < FH + m * 0.2;
      if (inside) e.entered = true;
      else if (e.entered && !e.owned && (Math.abs(e.x) > FW + m + 6 || Math.abs(e.y) > FH + m + 6)) e.dead = true;
      if (!e.owned && e.t > 40) e.dead = true;
      // body contact with small craft
      if (p.alive && e.kind !== 'boss' && e.kind !== 'turret' && e.entered) {
        const dx = p.x - e.x, dy = p.y - e.y, rr = e.r * 0.7 + 0.5;
        if (dx * dx + dy * dy < rr * rr) this.hitPlayer();
      }
    }
    this.enemies = this.enemies.filter(e => !e.dead);
  }

  private updateBullets(dt: number) {
    const p = this.player;
    for (const b of this.bullets) {
      b.t += dt;
      if (b.accel || b.turn) {
        let sp = Math.hypot(b.vx, b.vy);
        let a = Math.atan2(b.vy, b.vx);
        sp = clamp(sp + b.accel * dt, 2, b.maxV);
        a += b.turn * dt;
        b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp;
      }
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (Math.abs(b.x) > FW + 4 || Math.abs(b.y) > FH + 4) { b.dead = true; continue; }
      if (!p.alive || p.entering > 0) continue;
      const dx = b.x - p.x, dy = b.y - p.y;
      const d2 = dx * dx + dy * dy;
      const hr = b.size * 0.36 + 0.42;
      if (d2 < hr * hr) {
        if (p.invuln <= 0 && p.hitT <= 0) { b.dead = true; this.hitPlayer(); }
      } else if (!b.grazed && d2 < 3.2 * 3.2) {
        b.grazed = true;
        this.graze++;
        this.score += 50;
        this.audio.graze();
        this.sparkle(b.x * 0.5 + p.x * 0.5, b.y * 0.5 + p.y * 0.5);
      }
    }
    this.bullets = this.bullets.filter(b => !b.dead);
  }

  private updateItems(dt: number) {
    const p = this.player;
    for (const it of this.items) {
      it.t += dt;
      if (p.alive && (p.y > 22 || it.magnet || Math.hypot(it.x - p.x, it.y - p.y) < (p.focus ? 18 : 10))) {
        if (it.kind === 2 || p.y > 22) it.magnet = true;
      }
      if (it.magnet && p.alive) {
        const dx = p.x - it.x, dy = p.y - it.y, d = Math.hypot(dx, dy) || 1;
        it.vx = (dx / d) * 75; it.vy = (dy / d) * 75;
      } else {
        it.vx *= 0.95;
        it.vy = Math.max(it.vy - 30 * dt, -12);
      }
      it.x += it.vx * dt; it.y += it.vy * dt;
      if (p.alive && Math.hypot(it.x - p.x, it.y - p.y) < 2.6) {
        it.t = -1;
        if (it.kind === 0) {
          if (this.power < 4) { this.power++; this.audio.power(); this.events.message(this.power === 4 ? 'FULL POWER' : 'POWER UP', '', 0.9); }
          else this.score += 10_000;
        } else if (it.kind === 1) { this.bombs = Math.min(this.bombs + 1, 6); this.audio.power(); }
        else { this.score += 200; this.audio.item(); }
      }
      if (it.y < -FH - 5) it.t = -1;
    }
    this.items = this.items.filter(it => it.t >= 0);
  }

  private updateGales(dt: number) {
    for (const g of this.gales) {
      g.t += dt;
      const r = this.galeRadius(g);
      for (const b of this.bullets) {
        if (!b.dead && Math.hypot(b.x - g.x, b.y - g.y) < r) {
          b.dead = true;
          if (Math.random() < 0.5) this.dropItem(b.x, b.y, 2, true);
        }
      }
      if (g.t < 1.8) for (const e of this.enemies) {
        if (e.entered && Math.hypot(e.x - g.x, e.y - g.y) < r + e.r) this.damage(e, (e.kind === 'boss' || e.kind === 'turret' ? 0.6 : 1.6));
      }
    }
    this.gales = this.gales.filter(g => g.t < 2.0);
  }

  private galeRadius(g: Gale) { return 90 * (1 - Math.exp(-g.t * 2.2)); }

  private updateFx(dt: number) {
    for (const f of this.puffs) {
      f.life += dt / f.max;
      f.vx *= 1 - f.drag * dt; f.vy *= 1 - f.drag * dt;
      f.x += f.vx * dt; f.y += f.vy * dt - 4 * dt;
      f.r += f.grow * dt;
      f.grow *= 1 - 2.5 * dt;
    }
    this.puffs = this.puffs.filter(f => f.life < 1);
    for (const s of this.sparks) {
      s.life += dt / s.max;
      s.x += s.vx * dt; s.y += s.vy * dt;
      s.vx *= 1 - 3 * dt; s.vy *= 1 - 3 * dt;
    }
    this.sparks = this.sparks.filter(s => s.life < 1);
  }

  // ─── Effects ────────────────────────────────────────────────

  explode(x: number, y: number, scale: number) {
    this.audio.pop(scale);
    const n = Math.round(5 + scale * 5);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = rand(4, 16) * scale;
      const fire = i < n * 0.55;
      if (this.puffs.length > 900) break;
      this.puffs.push({
        x: x + Math.cos(a) * scale * 0.6, y: y + Math.sin(a) * scale * 0.6,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        r: rand(0.6, 1.2) * scale, grow: rand(3, 6) * scale,
        life: 0, max: fire ? rand(0.35, 0.55) : rand(0.7, 1.2),
        lit: fire ? FIRE_LIT : SMOKE_LIT, dark: fire ? FIRE_DARK : SMOKE_DARK,
        seed: Math.random(), drag: 3.5,
      });
    }
    for (let i = 0; i < 6 + scale * 6; i++) {
      const a = Math.random() * Math.PI * 2, sp = rand(20, 55) * Math.sqrt(scale);
      this.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: rand(0.25, 0.5), size: rand(0.5, 1.0) * Math.sqrt(scale), color: FIRE_LIT, kind: K.spark });
    }
    this.sparks.push({ x, y, vx: 0, vy: 0, life: 0, max: 0.25, size: 6 * scale, color: [1, 0.95, 0.75], kind: K.glow });
  }

  spark(x: number, y: number, color: RGB, n: number, size: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = rand(10, 30);
      this.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.2, size, color, kind: K.spark });
    }
  }

  sparkle(x: number, y: number) {
    if (this.sparks.length > 1200) return;
    this.sparks.push({ x, y, vx: rand(-4, 4), vy: rand(-4, 4), life: 0, max: 0.35, size: 0.9, color: [1, 1, 0.9], kind: K.sparkle });
  }

  dropItem(x: number, y: number, kind: 0 | 1 | 2, magnet = false) {
    if (this.items.length > 600) return;
    this.items.push({ x, y, vx: rand(-6, 6), vy: rand(8, 16), kind, t: 0, magnet });
  }

  // ─── Script API ─────────────────────────────────────────────

  spawn(kind: EnemyKind, x: number, y: number, ai: (e: Enemy, g: Game) => void, opts: Partial<Enemy> & { hpMul?: number } = {}): Enemy {
    const def = KINDS[kind];
    const scale = opts.scale ?? 1;
    const hp = def.hp * (opts.hpMul ?? 1) * scale * scale;
    const e: Enemy = {
      kind, def, x, y, vx: 0, vy: 0, angle: Math.PI, bank: 0, hp, maxHp: hp,
      r: def.r * scale, size: def.size * scale, scale,
      t: 0, timer: 0, state: 0, flash: 0, dead: false, entered: false, shielded: false, owned: false,
      drops: {}, p3: 0, ai, data: {},
      ...opts,
    };
    this.enemies.push(e);
    return e;
  }

  after(t: number, fn: () => void) { this.timers.push({ t, fn }); }

  aim(x: number, y: number) { return Math.atan2(this.player.y - y, this.player.x - x); }

  fire(x: number, y: number, angle: number, speed: number, style = 0, color: RGB = BUL.pink, size = 1.6, opt: { accel?: number; maxV?: number; turn?: number } = {}) {
    size *= 1.2;
    if (this.bullets.length > 2400 || this.state !== 'play') return;
    this.bullets.push({
      x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      size, style, color, t: 0, accel: opt.accel ?? 0, maxV: opt.maxV ?? 60, turn: opt.turn ?? 0, grazed: false, dead: false,
    });
  }

  fan(x: number, y: number, angle: number, n: number, spread: number, speed: number, style = 0, color: RGB = BUL.pink, size = 1.6) {
    for (let i = 0; i < n; i++) {
      const a = n === 1 ? angle : angle - spread / 2 + (spread * i) / (n - 1);
      this.fire(x, y, a, speed, style, color, size);
    }
  }

  ring(x: number, y: number, n: number, speed: number, offset = 0, style = 0, color: RGB = BUL.violet, size = 1.6, opt: { accel?: number; maxV?: number; turn?: number } = {}) {
    for (let i = 0; i < n; i++) this.fire(x, y, offset + (i / n) * Math.PI * 2, speed, style, color, size, opt);
  }

  clearBullets(toItems: boolean) {
    for (const b of this.bullets) {
      b.dead = true;
      if (toItems && Math.random() < 0.6) this.dropItem(b.x, b.y, 2, true);
      else this.sparkle(b.x, b.y);
    }
  }

  setBoss(e: Enemy | null, name = '') { this.boss = e; this.bossName = name; }
  message(text: string, sub = '', dur = 2.2) { this.events.message(text, sub, dur); }
  warning(on: boolean) { this.events.warning(on); if (on) this.audio.warning(); }
  rumble(s: number, w: number, ms: number) { this.events.rumble(s, w, ms); }
  music(name: 'stage' | 'boss' | null) { this.audio.play(name); }
  slowMo(t: number) { this.slow = t; }
  get playerAlive() { return this.player.alive; }

  // ─── Draw ───────────────────────────────────────────────────

  draw(b: Batch) {
    b.reset();
    const p = this.player;
    const t = this.realT;
    const shadowA = 0.22;
    const sh = (x: number, y: number, alt: number, size: number, sx = 0.8) => {
      b.push(x + SHADOW_DIR[0] * alt * 0.55, y + SHADOW_DIR[1] * alt * 0.55, 0, size * 1.1, K.shadow, size * sx, size * 0.85, 0, WHITE, shadowA);
    };

    for (const e of this.enemies) if (e.def.alt > 0) sh(e.x, e.y, e.def.alt * e.scale, e.size, e.kind === 'boss' ? 0.55 : e.kind === 'gunship' ? 0.45 : 0.8);
    if (p.alive) sh(p.x, p.y, 8, 3.2);

    // big to small, so small craft read on top of the Ark
    const order: EnemyKind[] = ['boss', 'turret', 'gunship', 'beetle', 'kite', 'puffer'];
    for (const k of order) for (const e of this.enemies) {
      if (e.kind !== k) continue;
      const lift = e.kind === 'turret' ? (e.data.lift ?? 0) * TILT : 0;
      b.push(e.x, e.y + lift, e.angle, e.size, e.def.model, e.bank, e.flash * 0.75, e.data.seed ?? 0, e.def.color, 1, e.def.color2, e.p3);
    }

    for (const it of this.items) {
      const pulse = 1 + 0.08 * Math.sin(it.t * 10);
      if (it.kind === 0) b.push(it.x, it.y, 0, 1.9 * pulse, K.pickup, 0, 0, 0, [1.0, 0.45, 0.25], 1);
      else if (it.kind === 1) b.push(it.x, it.y, 0, 1.9 * pulse, K.pickup, 1, 0, 0, [0.25, 0.65, 0.85], 1);
      else b.push(it.x, it.y, it.t * 4, 1.0, K.pickup, 2, 0, 0, [1.0, 0.85, 0.3], 1);
    }

    for (const s of this.shots) b.push(s.x, s.y, Math.atan2(s.vy, s.vx) - Math.PI / 2, s.size * 1.6, K.shot, 0, 0, 0, SHOT_COLOR, 0.85);

    if (p.alive) {
      const blink = p.invuln > 0 && Math.floor(t * 15) % 2 === 0 ? 0.45 : 1;
      const hit = p.hitT > 0 ? 1 : 0;
      b.push(p.x, p.y, 0, 3.3, K.player, p.bank, hit, 0, PLAYER_COLOR, blink, PLAYER_COLOR2);
      if (this.power >= 4) for (const o of this.options()) {
        b.push(o[0], o[1], 0, 2.4, K.glow, 0, 0, 0, [0.7, 1.0, 0.9], 0.9);
        b.push(o[0], o[1], t * 2, 1.0, K.sparkle, t * 2, 0, 0, [1, 1, 1], 1);
      }
    }

    for (const f of this.puffs) b.push(f.x, f.y, 0, f.r, K.puff, f.life, f.seed, 0, f.lit, 1, f.dark);
    for (const s of this.sparks) {
      const a = 1 - s.life;
      if (s.kind === K.spark) b.push(s.x, s.y, Math.atan2(s.vy, s.vx) - Math.PI / 2, s.size * (0.6 + Math.hypot(s.vx, s.vy) * 0.04), K.spark, 0, 0, 0, s.color, a);
      else if (s.kind === K.sparkle) b.push(s.x, s.y, 0, s.size * (1 - s.life * 0.5), K.sparkle, s.life * 3, 0, 0, s.color, a);
      else b.push(s.x, s.y, 0, s.size * (1 + s.life), K.glow, 0, 0, 0, s.color, a);
    }
    for (const g of this.gales) {
      const a = 1 - g.t / 2;
      b.push(g.x, g.y, 0, this.galeRadius(g), K.gale, 1 + g.t * 3, 0, 0, [0.95, 1.0, 1.0], a);
      b.push(g.x, g.y, 0, this.galeRadius(g) * 0.6, K.gale, 1, 0, 0, [0.8, 1.0, 0.95], a * 0.6);
    }

    for (const u of this.bullets) {
      const fadeIn = Math.min(1, u.t * 12);
      b.push(u.x, u.y, Math.atan2(u.vy, u.vx) - Math.PI / 2, u.size * (0.6 + 0.4 * fadeIn), u.style === 1 ? K.rice : K.orb, 0, 0, 0, u.color, 1);
    }
    if (p.alive && (p.focus || p.hitT > 0)) b.push(p.x, p.y, 0, 1.0, K.hitbox, 0, 0, 0, WHITE, 1);
  }
}
