// Persisted options. Each field is read through `settings` and saved on change.
export interface Settings {
  autofire: boolean;
  rumble: boolean;
  music: number; // 0..10
  sfx: number;   // 0..10
  quality: 'auto' | 'high' | 'medium' | 'low';
}

const KEY = 'ygg-galewing-settings';
const DEFAULTS: Settings = { autofire: false, rumble: true, music: 6, sfx: 7, quality: 'auto' };

function load(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULTS }; }
}

export const settings: Settings = load();

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage unavailable */ }
}

export function loadBest(): number {
  try { return Number(localStorage.getItem('ygg-galewing-best')) || 0; } catch { return 0; }
}
export function saveBest(v: number) {
  try { localStorage.setItem('ygg-galewing-best', String(v)); } catch { /* storage unavailable */ }
}
