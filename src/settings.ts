import { createSettings, loadNumber, saveNumber } from 'ygg-engine/settings';

// Persisted options. Each field is read through `settings` and saved on change.
export interface Settings {
  autofire: boolean;
  rumble: boolean;
  music: number; // 0..10
  sfx: number;   // 0..10
  quality: 'auto' | 'high' | 'medium' | 'low';
}

const store = createSettings<Settings>('ygg-galewing-settings', { autofire: false, rumble: true, music: 6, sfx: 7, quality: 'auto' });

export const settings: Settings = store.value;

export function saveSettings() { store.save(); }

export function loadBest(): number { return loadNumber('ygg-galewing-best'); }
export function saveBest(v: number) { saveNumber('ygg-galewing-best', v); }
