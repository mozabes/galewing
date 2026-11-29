// DOM HUD and menus. Menus are driven by Input.menu() so they work from the pad;
// mouse clicks work too. Every write is diffed so the HUD doesn't thrash layout.

import type { Game } from './game.js';
import type { MenuNav } from './input.js';

export interface MenuItem {
  label: string;
  value?: () => string;
  act?: () => void;
  left?: () => void;
  right?: () => void;
}

const $ = (id: string) => document.getElementById(id)!;

export class UI {
  private menuEl = $('menu');
  private cache = new Map<string, string>();
  private items: MenuItem[] = [];
  private sel = 0;
  private onBack: (() => void) | null = null;
  private msgT = 0;
  onMenuSound?: (kind: 'move' | 'confirm') => void;

  constructor() {
    this.menuEl.addEventListener('click', e => {
      const el = (e.target as HTMLElement).closest('[data-i]') as HTMLElement | null;
      if (!el) return;
      this.sel = Number(el.dataset.i);
      this.activate();
    });
  }

  get menuOpen() { return !this.menuEl.classList.contains('hidden'); }

  showMenu(title: string, sub: string, items: MenuItem[], onBack: (() => void) | null = null, extra = '') {
    this.items = items;
    this.sel = 0;
    this.onBack = onBack;
    this.menuEl.innerHTML = `
      <div class="card">
        ${title ? `<h1>${title}</h1>` : ''}
        ${sub ? `<div class="sub">${sub}</div>` : ''}
        ${extra}
        <div class="items">${items.map((it, i) => `<div class="mi" data-i="${i}"><span>${it.label}</span><span class="v"></span></div>`).join('')}</div>
        <div class="foot" id="menuFoot"></div>
      </div>`;
    this.menuEl.classList.remove('hidden');
    this.refresh();
  }

  hideMenu() { this.menuEl.classList.add('hidden'); this.items = []; }

  setFoot(html: string) { const f = document.getElementById('menuFoot'); if (f) f.innerHTML = html; }

  private refresh() {
    this.menuEl.querySelectorAll<HTMLElement>('.mi').forEach((el, i) => {
      el.classList.toggle('sel', i === this.sel);
      const v = this.items[i]?.value?.();
      const ve = el.querySelector('.v')!;
      ve.textContent = v != null ? `‹ ${v} ›` : '';
    });
  }

  private activate() {
    const it = this.items[this.sel];
    if (!it) return;
    if (it.act) { this.onMenuSound?.('confirm'); it.act(); }
    else if (it.right) { this.onMenuSound?.('move'); it.right(); }
    if (this.menuOpen) this.refresh();
  }

  navigate(n: MenuNav) {
    if (!this.menuOpen || this.items.length === 0) return;
    if (n.up) { this.sel = (this.sel + this.items.length - 1) % this.items.length; this.onMenuSound?.('move'); }
    if (n.down) { this.sel = (this.sel + 1) % this.items.length; this.onMenuSound?.('move'); }
    const it = this.items[this.sel];
    if (n.left && it.left) { it.left(); this.onMenuSound?.('move'); }
    if (n.right && it.right) { it.right(); this.onMenuSound?.('move'); }
    if (n.confirm) { this.activate(); return; }
    if (n.back && this.onBack) { this.onMenuSound?.('move'); this.onBack(); return; }
    this.refresh();
  }

  // ─── HUD ────────────────────────────────────────────────────

  private set(id: string, html: string) {
    if (this.cache.get(id) === html) return;
    this.cache.set(id, html);
    $(id).innerHTML = html;
  }

  message(text: string, sub = '', dur = 2.2) {
    const el = $('msg');
    el.innerHTML = `${text ? `<div class="big">${text}</div>` : ''}${sub ? `<div class="small">${sub}</div>` : ''}`;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    this.msgT = dur;
  }

  warning(on: boolean) { $('warning').classList.toggle('show', on); }

  layout(pf: { left: number; top: number; width: number; height: number }) {
    const r = document.documentElement.style;
    r.setProperty('--pf-left', `${pf.left}px`);
    r.setProperty('--pf-top', `${pf.top}px`);
    r.setProperty('--pf-w', `${pf.width}px`);
    r.setProperty('--pf-h', `${pf.height}px`);
    document.body.classList.toggle('narrow', pf.left < 190);
  }

  update(dt: number, g: Game, padName: string) {
    const playing = g.state !== 'title';
    document.body.classList.toggle('playing', playing);
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) $('msg').classList.remove('show'); }

    this.set('score', g.shownScore.toLocaleString());
    this.set('hi', g.best.toLocaleString());
    this.set('graze', String(g.graze));
    this.set('lives', '<i class="wing"></i>'.repeat(Math.max(0, Math.min(g.lives, 8))) || '<span class="none">—</span>');
    this.set('bombs', '<i class="gust"></i>'.repeat(Math.max(0, g.bombs)) || '<span class="none">—</span>');
    this.set('power', [1, 2, 3, 4].map(i => `<i class="pip${i <= g.power ? ' on' : ''}"></i>`).join('') + (g.power >= 4 ? '<b>MAX</b>' : ''));
    this.set('pad', padName ? `🎮 ${padName.replace(/\(.*?\)/g, '').trim().slice(0, 28)}` : 'keyboard · connect a gamepad any time');

    const b = g.boss;
    const bb = $('bossbar');
    bb.classList.toggle('show', !!b && b.entered);
    if (b) {
      const f = Math.max(0, Math.min(1, b.data.bar ?? b.hp / b.maxHp));
      this.set('bossname', g.bossName);
      ($('bossfill') as HTMLElement).style.width = `${(f * 100).toFixed(1)}%`;
    }
  }
}
