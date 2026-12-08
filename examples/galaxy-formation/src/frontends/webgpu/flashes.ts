import type { Point } from '../snapshot';
import { addSprite, type Renderer } from './renderer';

// A burst of light that changes size and fades where something happened, with the sprite kind it
// draws
type Flash = {
  x: number;
  y: number;
  z: number;
  color: Color;
  kind: number;
  age: number;
  life: number;
  from: number;
  to: number;
};
type Color = readonly [r: number, g: number, b: number];

const flashes: Flash[] = [];

export const colors = {
  supernova: [3, 3.6, 4],
  outburst: [5, 3.6, 2],
} as const satisfies Record<string, Color>;

/**
 * Starts a flash at a point. It changes from one size to another over its life in seconds and
 * fades as it goes. Sizes are in kiloparsecs, or in the page's pixels for a point of light.
 */
export function startFlash(
  position: Point,
  kind: number,
  color: Color,
  life: number,
  from: number,
  to: number
) {
  flashes.push({ ...position, color, kind, age: 0, life, from, to });
}

/** Ages each flash and adds those still alive to the glows to draw. */
export function drawFlashes(renderer: Renderer, seconds: number) {
  let kept = 0;
  for (const flash of flashes) {
    flash.age += seconds;
    const t = flash.age / flash.life;
    if (t >= 1) continue;
    flashes[kept++] = flash;
    // Eases out, so the flash bursts open and then slows
    const grown = 1 - (1 - t) ** 3;
    const [r, g, b] = flash.color;
    addSprite(
      renderer,
      renderer.glows,
      flash.x,
      flash.y,
      flash.z,
      flash.from + (flash.to - flash.from) * grown,
      r,
      g,
      b,
      (1 - t) ** 2,
      flash.kind
    );
  }
  flashes.length = kept;
}
