import { PAD, createInput, shapeStick, type InputDevice } from 'ygg-engine/input';

// Galewing's mapping over the engine device layer: one semantic snapshot per frame. Gamepad is first-class:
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
  private raw = createInput({ navDelay: 0.35, navRate: 0.11, navThreshold: 0.5 });
  onPad?: (connected: boolean, name: string) => void;

  constructor() {
    this.raw.onGamepad((on, name) => this.onPad?.(on, name));
  }

  get device(): InputDevice { return this.raw.device; }
  get padName(): string { return this.raw.gamepadName; }

  /** Call once per rendered frame, before poll()/menu(). */
  update(dt: number) { this.raw.update(dt); }

  private btn(i: number) { return this.raw.button(i); }
  private edge(i: number) { return this.raw.buttonPressed(i); }
  private key(...c: string[]) { return this.raw.held(...c); }
  private took(...c: string[]) { return this.raw.take(...c); }

  poll(autofire: boolean): Controls {
    let mx = (this.key('ArrowRight', 'KeyD') ? 1 : 0) - (this.key('ArrowLeft', 'KeyA') ? 1 : 0);
    let my = (this.key('ArrowUp', 'KeyW') ? 1 : 0) - (this.key('ArrowDown', 'KeyS') ? 1 : 0);
    if (mx && my) { mx *= Math.SQRT1_2; my *= Math.SQRT1_2; }
    if (this.raw.gamepadConnected) {
      const dx = (this.btn(PAD.Right) ? 1 : 0) - (this.btn(PAD.Left) ? 1 : 0);
      const dy = (this.btn(PAD.Up) ? 1 : 0) - (this.btn(PAD.Down) ? 1 : 0);
      // radial deadzone, reaching full speed a bit before the rim
      const [lx, ly] = shapeStick(...this.raw.stick('left'), { dead: DEAD, outer: 0.85 });
      if (dx || dy) { const l = Math.hypot(dx, dy); mx = dx / l; my = dy / l; }
      else if (lx || ly) { mx = lx; my = ly; }
    }
    const held = this.key('KeyZ', 'KeyJ', 'Space') || this.btn(PAD.A) || this.btn(PAD.RT);
    const shoot = autofire ? !(this.key('KeyC') || this.btn(PAD.Y)) : held;
    return {
      moveX: mx, moveY: my,
      shoot: shoot || (autofire && held),
      focus: this.key('ShiftLeft', 'ShiftRight') || this.btn(PAD.X) || this.btn(PAD.LT) || this.btn(PAD.LB),
      bomb: this.took('KeyX', 'KeyK') || this.edge(PAD.B) || this.edge(PAD.RB),
      pause: this.took('Escape', 'KeyP') || this.edge(PAD.Start),
    };
  }

  menu(): MenuNav {
    const d = this.raw.nav();
    return {
      up: d === 'up', down: d === 'down', left: d === 'left', right: d === 'right',
      confirm: this.took('Enter', 'KeyZ', 'Space', 'KeyJ') || this.edge(PAD.A),
      back: this.took('Escape', 'Backspace', 'KeyX') || this.edge(PAD.B),
    };
  }

  /** Start button / Enter as a pure "begin" edge (title, results). */
  start() { return this.took('Enter') || this.edge(PAD.Start) || this.edge(PAD.A); }

  /** Drop any queued key presses (e.g. after a menu closes). */
  flush() { this.raw.flush(); }

  rumble(strong: number, weak: number, ms: number) { this.raw.rumble(strong, weak, ms); }
}
