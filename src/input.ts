// Keyboard + gamepad → one semantic snapshot per frame. Gamepad is first-class:
// every screen and menu works without touching the keyboard.
//
// Gamepad (standard mapping):
//   LS / D-pad  move                 A / RT   shoot (hold)
//   X / LT / LB focus (slow + tight) B / RB   gale bomb
//   Start       pause                Menus: D-pad/LS navigate, A confirm, B back
// Keyboard: arrows/WASD move, Z/J shoot, Shift focus, X/K bomb, Esc/P pause, Enter confirm.

export interface Controls {
  moveX: number; // -1..1, screen right
  moveY: number; // -1..1, screen up
  shoot: boolean;
  focus: boolean;
  bomb: boolean;  // edge
  pause: boolean; // edge
}

export interface MenuNav { up: boolean; down: boolean; left: boolean; right: boolean; confirm: boolean; back: boolean }

const DEAD = 0.22;

export class Input {
  private keys = new Set<string>();
  private pressed = new Set<string>();
  private padPrev: boolean[] = [];
  private padNow: boolean[] = [];
  private padEdge: boolean[] = [];
  private pad: Gamepad | null = null;
  private lx = 0;
  private ly = 0;
  private navDir = '';
  private navT = 0;
  private navFire = '';
  device: 'keyboard' | 'gamepad' = 'keyboard';
  padName = '';
  onPad?: (connected: boolean, name: string) => void;

  constructor() {
    window.addEventListener('keydown', e => {
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
      this.device = 'keyboard';
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('gamepadconnected', e => { this.padName = e.gamepad.id; this.onPad?.(true, e.gamepad.id); });
    window.addEventListener('gamepaddisconnected', e => { this.padName = ''; this.onPad?.(false, e.gamepad.id); });
  }

  /** Call once per rendered frame, before poll()/menu(). */
  update(dt: number) {
    this.pad = null;
    for (const g of navigator.getGamepads?.() ?? []) if (g && g.connected) { this.pad = g; break; }
    const p = this.pad;
    this.padPrev = this.padNow;
    this.padNow = [];
    this.lx = 0; this.ly = 0;
    if (p) {
      for (let i = 0; i < p.buttons.length; i++) this.padNow[i] = p.buttons[i].pressed || p.buttons[i].value > 0.3;
      const x = p.axes[0] ?? 0, y = -(p.axes[1] ?? 0);
      const m = Math.hypot(x, y);
      if (m > DEAD) {
        // radial deadzone, reaching full speed a bit before the rim
        const k = Math.min(1, (m - DEAD) / (0.85 - DEAD)) / m;
        this.lx = x * k; this.ly = y * k;
      }
      if (this.padNow.some(Boolean) || m > DEAD) this.device = 'gamepad';
    }
    this.padEdge = this.padNow.map((v, i) => v && !this.padPrev[i]);

    // menu auto-repeat
    const n = this.rawNav();
    const dir = n.up ? 'u' : n.down ? 'd' : n.left ? 'l' : n.right ? 'r' : '';
    this.navFire = '';
    if (dir !== this.navDir) { this.navDir = dir; this.navT = 0.35; this.navFire = dir; }
    else if (dir) { this.navT -= dt; if (this.navT <= 0) { this.navT = 0.11; this.navFire = dir; } }
  }

  private btn(i: number) { return !!this.padNow[i]; }
  private edge(i: number) { return !!this.padEdge[i]; }
  private key(...c: string[]) { return c.some(k => this.keys.has(k)); }
  private took(...c: string[]) { let any = false; for (const k of c) if (this.pressed.delete(k)) any = true; return any; }

  private rawNav() {
    const dz = 0.5;
    return {
      up: this.key('ArrowUp', 'KeyW') || this.btn(12) || this.ly > dz,
      down: this.key('ArrowDown', 'KeyS') || this.btn(13) || this.ly < -dz,
      left: this.key('ArrowLeft', 'KeyA') || this.btn(14) || this.lx < -dz,
      right: this.key('ArrowRight', 'KeyD') || this.btn(15) || this.lx > dz,
    };
  }

  poll(autofire: boolean): Controls {
    let mx = (this.key('ArrowRight', 'KeyD') ? 1 : 0) - (this.key('ArrowLeft', 'KeyA') ? 1 : 0);
    let my = (this.key('ArrowUp', 'KeyW') ? 1 : 0) - (this.key('ArrowDown', 'KeyS') ? 1 : 0);
    if (mx && my) { mx *= Math.SQRT1_2; my *= Math.SQRT1_2; }
    if (this.pad) {
      const dx = (this.btn(15) ? 1 : 0) - (this.btn(14) ? 1 : 0);
      const dy = (this.btn(12) ? 1 : 0) - (this.btn(13) ? 1 : 0);
      if (dx || dy) { const l = Math.hypot(dx, dy); mx = dx / l; my = dy / l; }
      else if (this.lx || this.ly) { mx = this.lx; my = this.ly; }
    }
    const held = this.key('KeyZ', 'KeyJ', 'Space') || this.btn(0) || this.btn(7);
    const shoot = autofire ? !(this.key('KeyC') || this.btn(3)) : held;
    return {
      moveX: mx, moveY: my,
      shoot: shoot || (autofire && held),
      focus: this.key('ShiftLeft', 'ShiftRight') || this.btn(2) || this.btn(6) || this.btn(4),
      bomb: this.took('KeyX', 'KeyK') || this.edge(1) || this.edge(5),
      pause: this.took('Escape', 'KeyP') || this.edge(9),
    };
  }

  menu(): MenuNav {
    const f = this.navFire;
    this.navFire = '';
    return {
      up: f === 'u', down: f === 'd', left: f === 'l', right: f === 'r',
      confirm: this.took('Enter', 'KeyZ', 'Space', 'KeyJ') || this.edge(0),
      back: this.took('Escape', 'Backspace', 'KeyX') || this.edge(1),
    };
  }

  /** Start button / Enter as a pure "begin" edge (title, results). */
  start() { return this.took('Enter') || this.edge(9) || this.edge(0); }

  /** Drop any queued key presses (e.g. after a menu closes). */
  flush() { this.pressed.clear(); this.padEdge = []; }

  rumble(strong: number, weak: number, ms: number) {
    const act = (this.pad as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, o: object) => Promise<unknown> } }) | null)?.vibrationActuator;
    void act?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
  }
}
