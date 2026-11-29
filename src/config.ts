// Playfield half-extents in game units. The field is a fixed ~5:6 portrait well,
// centered on screen; the world below renders edge to edge.
export const FW = 42;
export const FH = 50;

/** Fixed simulation step. Everything gameplay-side ticks at exactly 60 Hz. */
export const STEP = 1 / 60;

/** World units the camera advances per second. Biomes in world.wgsl key off camera z. */
export const SCROLL = 22;
/** Offset from camera z to the ground under the middle of the screen. */
export const VIEW_AHEAD = 80;

/** Actor view tilt: how much of a ship's front/back the camera sees. */
export const TILT = 0.28;

/** Toward the sun, world frame (x right, y up, z forward/screen-up). */
const s = [-0.5, 0.75, 0.45];
const sl = Math.hypot(s[0], s[1], s[2]);
export const SUN_WORLD: [number, number, number] = [s[0] / sl, s[1] / sl, s[2] / sl];
/** Same sun in the actor screen frame (x right, y screen-up, z toward camera). */
export const SUN_SCREEN: [number, number, number] = [SUN_WORLD[0], SUN_WORLD[2], SUN_WORLD[1]];
/** Screen offset per unit of altitude for drop shadows (shadows fall away from the sun). */
export const SHADOW_DIR: [number, number] = [-SUN_SCREEN[0] / SUN_SCREEN[2], -SUN_SCREEN[1] / SUN_SCREEN[2]];

export const MAX_INSTANCES = 12000;

export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
