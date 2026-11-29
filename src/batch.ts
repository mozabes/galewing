// CPU-side instance buffer for actors.wgsl. One push = one quad.
import { MAX_INSTANCES } from './config.js';

export const INSTANCE_FLOATS = 16;

// Shape ids, must match actors.wgsl.
export const K = {
  orb: 0, rice: 1, shot: 2, puff: 3, spark: 4, shadow: 5, gale: 6, pickup: 7, hitbox: 8, sparkle: 9, glow: 10,
  player: 20, puffer: 21, kite: 22, gunship: 23, beetle: 24, boss: 25, turret: 26,
} as const;

export type RGB = readonly [number, number, number];

export class Batch {
  readonly data = new Float32Array(MAX_INSTANCES * INSTANCE_FLOATS);
  count = 0;

  reset() { this.count = 0; }

  push(
    x: number, y: number, angle: number, size: number, kind: number,
    p0: number, p1: number, p2: number,
    c: RGB, a: number, c2: RGB = c, p3 = 0,
  ) {
    if (this.count >= MAX_INSTANCES) return;
    const o = this.count++ * INSTANCE_FLOATS;
    const d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = angle; d[o + 3] = size;
    d[o + 4] = kind; d[o + 5] = p0; d[o + 6] = p1; d[o + 7] = p2;
    d[o + 8] = c[0]; d[o + 9] = c[1]; d[o + 10] = c[2]; d[o + 11] = a;
    d[o + 12] = c2[0]; d[o + 13] = c2[1]; d[o + 14] = c2[2]; d[o + 15] = p3;
  }
}
