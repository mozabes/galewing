// Synthesized sound: SFX bank and a tiny lookahead sequencer playing two songs
// (a breezy stage theme and a driving boss theme). No audio assets. Context,
// buses, noise and the tone/noise primitives come from ygg-engine/audio.

import { createSynth } from 'ygg-engine/audio';

type Song = 'stage' | 'boss' | 'clear';

interface Chord { root: number; minor: boolean }

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

interface SongDef { bpm: number; chords: Chord[]; scale: number[]; tonic: number; melody: (number | null)[]; drive: boolean }

function makeSong(bpm: number, chords: Chord[], tonic: number, scale: number[], seed: number, drive: boolean): SongDef {
  const r = rng(seed);
  // Melody on 8th notes: chord tones on strong beats, stepwise scale motion between.
  const bars = chords.length;
  const melody: (number | null)[] = [];
  const pool: number[] = [];
  for (let o = 0; o < 3; o++) for (const s of scale) pool.push(tonic + 12 + o * 12 + s);
  let idx = Math.floor(pool.length / 3);
  const phrase: (number | null)[] = [];
  for (let b = 0; b < Math.min(bars, 4); b++) {
    const ch = chords[b];
    const tones = [0, ch.minor ? 3 : 4, 7].map(x => ch.root + x);
    for (let e = 0; e < 8; e++) {
      if (e % 4 === 0) {
        // snap to the nearest chord tone
        let best = idx, bd = 99;
        for (let i = 0; i < pool.length; i++) {
          if (!tones.some(t => (pool[i] - t) % 12 === 0)) continue;
          const d = Math.abs(i - idx);
          if (d < bd) { bd = d; best = i; }
        }
        idx = best;
        phrase.push(pool[idx]);
      } else if (r() < 0.28) {
        phrase.push(null);
      } else {
        idx = Math.max(3, Math.min(pool.length - 4, idx + Math.floor(r() * 5) - 2));
        phrase.push(pool[idx]);
      }
    }
  }
  for (let b = 0; b < bars; b++) {
    for (let e = 0; e < 8; e++) {
      let n = phrase[(b % 4) * 8 + e];
      // second half answers the first: a little higher, resolving to the tonic
      if (b === bars - 1 && e >= 4) n = e === 4 ? tonic + 12 : null;
      melody.push(n);
    }
  }
  return { bpm, chords, scale, tonic, melody, drive };
}

const MAJ = [0, 2, 4, 7, 9];
const MIN = [0, 3, 5, 7, 10];
const C = (root: number, minor = false): Chord => ({ root, minor });

const SONGS: Record<Song, SongDef> = {
  // D major: D A Bm G | G A D D
  stage: makeSong(124, [C(50), C(57), C(59, true), C(55), C(55), C(57), C(50), C(50)], 62, MAJ, 7, false),
  // D minor: Dm Bb C A | Dm Bb Gm A
  boss: makeSong(150, [C(50, true), C(58), C(60), C(57), C(50, true), C(58), C(55, true), C(57)], 62, MIN, 23, true),
  clear: makeSong(100, [C(55), C(57), C(50), C(50)], 62, MAJ, 3, false),
};

export class Audio {
  private synth = createSynth({
    buses: { sfx: 0.7 * 0.6, music: 0.6 * 0.5 },
    onUnlock: (ctx) => {
      // a little echo on the music makes the square waves sit back
      this.delay = ctx.createDelay(1);
      this.delay.delayTime.value = 0.36;
      const fb = ctx.createGain(); fb.gain.value = 0.28;
      const wet = ctx.createGain(); wet.gain.value = 0.25;
      this.delay.connect(fb).connect(this.delay);
      this.delay.connect(wet).connect(this.synth.bus('music'));
      this.setVolumes(this.musicVol, this.sfxVol);
      this.timer = window.setInterval(() => this.schedule(), 25);
    },
  });
  private song: SongDef | null = null;
  private songName: Song | null = null;
  private step = 0;
  private nextT = 0;
  private timer = 0;
  private delay!: DelayNode;
  musicVol = 0.6;
  sfxVol = 0.7;

  private get ctx() { return this.synth.context; }
  private get musicBus() { return this.synth.bus('music'); }

  unlock() { this.synth.unlock(); }

  setVolumes(music: number, sfx: number) {
    this.musicVol = music; this.sfxVol = sfx;
    this.synth.setBusGain('music', music * 0.5);
    this.synth.setBusGain('sfx', sfx * 0.6);
  }

  play(name: Song | null) {
    if (name === this.songName) return;
    this.songName = name;
    this.song = name ? SONGS[name] : null;
    this.step = 0;
    if (this.ctx) this.nextT = this.ctx.currentTime + 0.08;
  }

  // ─── Sequencer ──────────────────────────────────────────────

  private schedule() {
    const ctx = this.ctx;
    const s = this.song;
    if (!ctx || !s) return;
    const sixteenth = 60 / s.bpm / 4;
    if (this.nextT < ctx.currentTime - 0.2) this.nextT = ctx.currentTime + 0.05;
    while (this.nextT < ctx.currentTime + 0.12) {
      this.playStep(s, this.step, this.nextT, sixteenth);
      this.step++;
      this.nextT += sixteenth;
    }
  }

  private playStep(s: SongDef, step: number, t: number, six: number) {
    const total = s.chords.length * 16;
    const st = step % total;
    const bar = Math.floor(st / 16);
    const pos = st % 16;
    const ch = s.chords[bar];
    const tri = [0, ch.minor ? 3 : 4, 7];
    // pad on the downbeat
    if (pos === 0) for (const iv of tri) this.voice('sawtooth', mtof(ch.root + 12 + iv), t, six * 16, 0.018, 700, 0.4);
    // bass
    const bassHit = s.drive ? pos % 2 === 0 : pos % 4 === 0 || pos === 6 || pos === 14;
    if (bassHit) {
      const n = ch.root - 12 + ((pos === 8 || pos === 14) ? 7 : 0);
      this.voice('triangle', mtof(n), t, six * 1.8, 0.16, 1200, 0.005);
    }
    // arpeggio
    if (s.drive || pos % 2 === 0) {
      const n = ch.root + 24 + tri[(pos >> (s.drive ? 0 : 1)) % 3] + (pos >= 8 ? 12 : 0);
      this.voice('square', mtof(n), t, six * 0.9, 0.022, 2200, 0.003, true);
    }
    // melody on eighths
    if (pos % 2 === 0) {
      const m = s.melody[bar * 8 + pos / 2];
      if (m != null) {
        const dur = six * (s.drive ? 1.8 : 3.2);
        this.voice('triangle', mtof(m), t, dur, 0.09, 4000, 0.012, true, true);
        this.voice('sine', mtof(m + 12), t, dur, 0.025, 4000, 0.012, false, true);
      }
    }
    // drums
    if (pos % 8 === 0 || (s.drive && pos === 10)) this.kick(t);
    if (pos % 8 === 4) this.snare(t);
    if (pos % 2 === 0 || s.drive) this.hat(t, pos % 4 === 2 ? 0.05 : 0.025);
  }

  private voice(type: OscillatorType, f: number, t: number, dur: number, gain: number, cutoff: number, attack: number, echo = false, vibrato = false) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    if (vibrato) {
      const lfo = ctx.createOscillator(); const lg = ctx.createGain();
      lfo.frequency.value = 5.5; lg.gain.value = f * 0.006;
      lfo.connect(lg).connect(o.frequency);
      lfo.start(t); lfo.stop(t + dur + 0.1);
    }
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp).connect(g).connect(this.musicBus);
    if (echo) g.connect(this.delay);
    o.start(t); o.stop(t + dur + 0.05);
  }

  private kick(t: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(this.musicBus); o.start(t); o.stop(t + 0.22);
  }
  private snare(t: number) { this.synth.noise('music', { filter: 'bandpass', f0: 1800, dur: 0.16, gain: 0.14, at: t }); }
  private hat(t: number, gain: number) { this.synth.noise('music', { filter: 'highpass', f0: 7000, dur: 0.04, gain, at: t }); }

  // ─── SFX ────────────────────────────────────────────────────

  private gate(name: string, gap: number) { return this.synth.gate(name, gap); }
  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number) {
    this.synth.tone('sfx', type, f0, f1, dur, gain);
  }
  private whoosh(f0: number, f1: number, dur: number, gain: number) {
    this.synth.noise('sfx', { f0, f1, dur, gain, loop: true });
  }

  shot() { if (this.gate('shot', 0.075)) this.whoosh(5000, 1500, 0.05, 0.05); }
  hit() { if (this.gate('hit', 0.04)) this.tone('triangle', 900, 500, 0.04, 0.05); }
  tink() { if (this.gate('tink', 0.06)) this.tone('square', 2400, 1800, 0.03, 0.02); }
  pop(size = 1) {
    if (!this.gate('pop' + (size > 1.5 ? 'L' : 'S'), 0.03)) return;
    this.whoosh(2500 * Math.min(size, 2), 100, 0.18 + 0.25 * size, 0.18 * Math.min(size, 2.5));
    this.tone('sine', 180 / Math.sqrt(size), 40, 0.15 + 0.2 * size, 0.2 * Math.min(size, 2));
  }
  graze() { if (this.gate('graze', 0.05)) this.tone('sine', 2600, 3200, 0.03, 0.025); }
  item() { if (this.gate('item', 0.04)) this.tone('sine', 1300 + Math.random() * 300, 2100, 0.07, 0.05); }
  power() { if (this.gate('power', 0.2)) { this.tone('triangle', 520, 1040, 0.18, 0.1); this.tone('triangle', 780, 1560, 0.22, 0.06); } }
  gale() { if (this.gate('gale', 0.3)) { this.whoosh(300, 6000, 0.5, 0.4); this.whoosh(6000, 200, 1.6, 0.35); this.tone('sine', 90, 45, 1.2, 0.3); } }
  death() { if (this.gate('death', 0.5)) { this.tone('sawtooth', 700, 40, 1.2, 0.15); this.whoosh(6000, 80, 1.5, 0.45); } }
  warning() { if (this.gate('warn', 0.4)) { this.tone('square', 440, 440, 0.35, 0.06); this.tone('square', 466, 466, 0.35, 0.04); } }
  extend() { if (this.gate('extend', 0.5)) for (let i = 0; i < 3; i++) setTimeout(() => this.ctx && this.tone('triangle', 660 * (1 + i * 0.25), 1320, 0.2, 0.08), i * 90); }
  menu() { if (this.gate('menu', 0.03)) this.tone('triangle', 880, 990, 0.05, 0.05); }
  confirm() { if (this.gate('confirm', 0.05)) { this.tone('triangle', 660, 1320, 0.12, 0.08); } }

  dispose() { clearInterval(this.timer); }
}
