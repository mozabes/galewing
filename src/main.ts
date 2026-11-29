import { initWebGPU, createLoop } from 'ygg-engine';
import { FW, FH, STEP, SUN_SCREEN, SUN_WORLD, TILT } from './config.js';
import { Batch } from './batch.js';
import { Audio } from './audio.js';
import { Game } from './game.js';
import { Input } from './input.js';
import { UI, type MenuItem } from './ui.js';
import { createGameRenderer, type FrameInput, type WorldCamera } from './renderer.js';
import { settings, saveSettings } from './settings.js';
import { spawnArk } from './boss.js';

const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const params = new URLSearchParams(location.search);
const headless = navigator.webdriver;
const DPR = Math.min(window.devicePixelRatio || 1, 1.5);

function resize() {
  const w = Math.max(1, Math.floor(canvas.clientWidth * DPR));
  const h = Math.max(1, Math.floor(canvas.clientHeight * DPR));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}
resize();

let gpu;
try {
  gpu = await initWebGPU(canvas);
} catch (err) {
  document.getElementById('nogpu')!.classList.add('show');
  throw err;
}
gpu.device.lost.then(info => console.error('[galewing] device lost:', info.reason, info.message));
gpu.device.addEventListener('uncapturederror', e => console.error('[galewing] gpu error:', (e as GPUUncapturedErrorEvent).error.message));

const renderer = createGameRenderer(gpu);
const audio = new Audio();
const input = new Input();
const ui = new UI();
const batch = new Batch();

const game = new Game(audio, {
  message: (t, s, d) => ui.message(t, s, d),
  warning: on => ui.warning(on),
  over: () => showGameOver(),
  clear: stats => showClear(stats),
  rumble: (s, w, ms) => { if (settings.rumble) input.rumble(s, w, ms); },
});

ui.onMenuSound = k => (k === 'move' ? audio.menu() : audio.confirm());
const applyVolumes = () => audio.setVolumes(settings.music / 10, settings.sfx / 10);
applyVolumes();

// ─── Menus ────────────────────────────────────────────────────

const FOOT = `
  <kbd>LS</kbd>/<kbd>D-pad</kbd> fly · <kbd>A</kbd>/<kbd>RT</kbd> shoot · <kbd>X</kbd>/<kbd>LT</kbd> focus · <kbd>B</kbd>/<kbd>RB</kbd> gale · <kbd>Start</kbd> pause<br/>
  keyboard: arrows · <kbd>Z</kbd> shoot · <kbd>Shift</kbd> focus · <kbd>X</kbd> gale · <kbd>Esc</kbd> pause`;

const cycle = <T,>(list: readonly T[], v: T, d: number) => list[(list.indexOf(v) + d + list.length) % list.length];
const QUALITIES = ['auto', 'high', 'medium', 'low'] as const;

function optionItems(): MenuItem[] {
  const vol = (k: 'music' | 'sfx'): MenuItem => ({
    label: k === 'music' ? 'Music' : 'Sound',
    value: () => (settings[k] === 0 ? 'off' : String(settings[k])),
    left: () => { settings[k] = Math.max(0, settings[k] - 1); applyVolumes(); saveSettings(); },
    right: () => { settings[k] = Math.min(10, settings[k] + 1); applyVolumes(); saveSettings(); },
  });
  const flag = (label: string, k: 'autofire' | 'rumble'): MenuItem => {
    const flip = () => { settings[k] = !settings[k]; saveSettings(); };
    return { label, value: () => (settings[k] ? 'on' : 'off'), left: flip, right: flip };
  };
  return [
    vol('music'), vol('sfx'),
    flag('Auto-fire', 'autofire'),
    flag('Rumble', 'rumble'),
    {
      label: 'Quality', value: () => settings.quality,
      left: () => { settings.quality = cycle(QUALITIES, settings.quality, -1); saveSettings(); applyQuality(); },
      right: () => { settings.quality = cycle(QUALITIES, settings.quality, 1); saveSettings(); applyQuality(); },
    },
  ];
}

function showTitle() {
  ui.showMenu('Galewing', 'a shmup on the high winds', [
    { label: 'Take off', act: () => { start(); } },
    { label: 'Options', act: () => showOptions(showTitle) },
  ], null);
  ui.setFoot(FOOT);
}

function showOptions(back: () => void) {
  ui.showMenu('<span style="font-size:34px">Options</span>', '', [...optionItems(), { label: 'Back', act: back }], back);
  ui.setFoot('<kbd>◀ ▶</kbd> change · <kbd>B</kbd> back<br/>Auto-fire on: hold <kbd>Y</kbd>/<kbd>C</kbd> to hold fire.');
}

function showPause() {
  game.paused = true;
  ui.showMenu('<span style="font-size:34px">Paused</span>', '', [
    { label: 'Resume', act: resume },
    { label: 'Restart stage', act: start },
    { label: 'Options', act: () => showOptions(showPause) },
    { label: 'Quit to title', act: () => { game.toTitle(); showTitle(); } },
  ], resume);
  ui.setFoot(FOOT);
}

function resume() { ui.hideMenu(); game.paused = false; input.flush(); }

function start() {
  audio.unlock();
  ui.hideMenu();
  input.flush();
  game.begin();
}

function showGameOver() {
  ui.showMenu('<span style="font-size:40px">Grounded</span>', `score ${game.score.toLocaleString()} · hi ${game.best.toLocaleString()}`, [
    { label: 'Try again', act: start },
    { label: 'Title', act: () => { game.toTitle(); showTitle(); } },
  ], null);
}

function showClear(s: { score: number; bonus: number; lives: number; bombs: number; graze: number; escaped: boolean }) {
  const extra = `<table class="res">
    <tr><td>Graze</td><td>${s.graze}</td></tr>
    <tr><td>Wings left</td><td>${s.lives}</td></tr>
    <tr><td>Gales left</td><td>${s.bombs}</td></tr>
    <tr><td>Clear bonus</td><td>${s.bonus.toLocaleString()}</td></tr>
    <tr><td><b>Total</b></td><td><b>${s.score.toLocaleString()}</b></td></tr></table>`;
  ui.showMenu(`<span style="font-size:40px">${s.escaped ? 'The Ark escaped' : 'Stage clear!'}</span>`, s.escaped ? 'it rode the wind away — bring more power next time' : 'the Vale is quiet again — more stages on the wind soon', [
    { label: 'Fly again', act: start },
    { label: 'Title', act: () => { game.toTitle(); showTitle(); } },
  ], null, extra);
}

input.onPad = (on, name) => ui.message('', on ? `gamepad connected — ${name.replace(/\(.*?\)/g, '').trim().slice(0, 32)}` : 'gamepad disconnected', 2);

// ─── Camera & layout ─────────────────────────────────────────

const CAM_H = 150;
const PITCH = (62 * Math.PI) / 180;
const TAN_HALF = Math.tan((25 * Math.PI) / 180);
let camX = 0;

function worldCamera(): WorldCamera {
  const target = game.state === 'title' ? Math.sin(game.flyT * 0.15) * 12 : game.player.x * 0.3;
  camX += (target - camX) * 0.06;
  return {
    pos: [camX + game.shake * Math.sin(game.realT * 70) * 0.8, CAM_H, game.worldZ],
    fwd: [0, -Math.sin(PITCH), Math.cos(PITCH)],
    right: [1, 0, 0],
    up: [0, Math.cos(PITCH), Math.sin(PITCH)],
    tanHalfFov: TAN_HALF,
  };
}

function viewHalf(): [number, number] {
  const aspect = canvas.width / canvas.height;
  const m = 1.03;
  if (aspect >= FW / FH) return [FH * m * aspect, FH * m];
  return [FW * m, (FW * m) / aspect];
}

// ─── Quality / dynamic resolution ────────────────────────────

const pinned = params.get('scale');
let frameAvg = 1 / 60;
function applyQuality() {
  if (pinned) { renderer.worldScale = Number(pinned); return; }
  if (settings.quality === 'high') renderer.worldScale = 1;
  if (settings.quality === 'medium') renderer.worldScale = 0.7;
  if (settings.quality === 'low') renderer.worldScale = 0.5;
}
applyQuality();
let dynTimer = 0;
function dynamicRes(dt: number) {
  if (pinned || settings.quality !== 'auto' || headless) return;
  frameAvg += (dt - frameAvg) * 0.05;
  dynTimer += dt;
  if (dynTimer < 0.5) return;
  dynTimer = 0;
  if (frameAvg > 1 / 50 && renderer.worldScale > 0.4) renderer.worldScale = Math.max(0.4, renderer.worldScale - 0.08);
  else if (frameAvg < 1 / 63 && renderer.worldScale < 1) renderer.worldScale = Math.min(1, renderer.worldScale + 0.04);
}

function frameInput(time: number): FrameInput {
  const vh = viewHalf();
  const s = game.shake;
  return {
    time,
    cam: worldCamera(),
    sunWorld: SUN_WORLD,
    sunScreen: SUN_SCREEN,
    tilt: TILT,
    viewHalf: vh,
    playfieldNdc: [FW / vh[0], FH / vh[1]],
    shake: [Math.sin(game.realT * 83) * s * 0.7, Math.cos(game.realT * 71) * s * 0.7],
    flash: game.flash * 0.6,
    fade: game.fade,
    wind: game.state === 'title' ? 0.6 : 1,
    instances: batch.data,
    instanceCount: batch.count,
  };
}

// ─── Loop ─────────────────────────────────────────────────────

let acc = 0;
let lastPf = '';
const loop = createLoop();
loop.tick.add((dt, elapsed) => {
  resize();
  dynamicRes(dt);
  input.update(dt);

  const vh = viewHalf();
  const pf = { width: (canvas.clientWidth * FW) / vh[0], height: (canvas.clientHeight * FH) / vh[1], left: 0, top: 0 };
  pf.left = (canvas.clientWidth - pf.width) / 2;
  pf.top = (canvas.clientHeight - pf.height) / 2;
  const key = `${pf.left}|${pf.top}|${pf.width}`;
  if (key !== lastPf) { lastPf = key; ui.layout(pf); }

  if (ui.menuOpen) ui.navigate(input.menu());
  const c = input.poll(settings.autofire);
  if (!ui.menuOpen && c.pause && game.state === 'play') showPause();
  if (game.state === 'play' && !game.paused && document.hidden) showPause();

  acc = Math.min(acc + dt, STEP * 5);
  while (acc >= STEP) {
    game.step(c);
    c.bomb = false;
    acc -= STEP;
  }
  game.draw(batch);
  ui.update(dt, game, input.padName);
  renderer.render(frameInput(elapsed), !headless);
});
loop.start();
showTitle();

window.addEventListener('blur', () => { if (game.state === 'play' && !game.paused) showPause(); });

// Debug / headless hooks.
(window as unknown as Record<string, unknown>).__gale = {
  game, renderer, input,
  start,
  spawnArk: () => spawnArk(game),
  /** Fast-forward n sim steps with idle (or given) controls. */
  advance: (n: number, ctl = {}) => {
    for (let i = 0; i < n; i++) game.step({ moveX: 0, moveY: 0, shoot: true, focus: false, bomb: false, pause: false, ...ctl });
  },
  /** GPU time per frame (ms) for n offscreen frames at the current world scale. */
  bench: async (n = 20) => {
    game.draw(batch);
    renderer.render(frameInput(game.realT), false);
    await gpu.device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) renderer.render(frameInput(game.realT + i / 60), false);
    await gpu.device.queue.onSubmittedWorkDone();
    return (performance.now() - t0) / n;
  },
  capture: () => { game.draw(batch); return renderer.capture(frameInput(game.realT)); },
};
