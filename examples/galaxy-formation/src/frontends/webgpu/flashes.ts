import type { World } from 'koota';
import { Outbursts } from '../../black-holes/traits';
import { Supernovae } from '../../stars/traits';
import { Pace } from '../../time/traits';
import { addSprite } from './renderer';
import { Flash, WebGPURenderer } from './traits';

/**
 * Starts a flash for each supernova and black hole outburst of the step the simulation just took.
 * A supernova is a point of light that flares and fades, far smaller than the galaxy, drawn with
 * the spikes a telescope gives a bright point so it catches the eye. What it leaves is the hot gas
 * around it, which the gas colors show. A black hole heating its surroundings flares brighter and
 * longer, a point too at this scale.
 */
export function startFlashes(world: World) {
  for (const { x, y, z } of world.get(Supernovae)!) {
    world.spawn(Flash({ position: [x, y, z], color: [3, 3.6, 4], life: 1.2, from: 40, to: 12 }));
  }
  for (const { x, y, z } of world.get(Outbursts)!) {
    world.spawn(Flash({ position: [x, y, z], color: [5, 3.6, 2], life: 2, from: 90, to: 24 }));
  }
}

/** Ages each flash, adds those still alive to the glows to draw and ends the rest. */
export function drawFlashes(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const { seconds } = world.get(Pace)!;
  world.query(Flash).each((flash, entity) => {
    flash.age += seconds;
    const t = flash.age / flash.life;
    if (t >= 1) {
      entity.destroy();
      return;
    }
    // Eases out, so the flash bursts open and then slows
    const grown = 1 - (1 - t) ** 3;
    const [x, y, z] = flash.position;
    const [r, g, b] = flash.color;
    const size = flash.from + (flash.to - flash.from) * grown;
    addSprite(renderer, renderer.glows, x, y, z, size, r, g, b, (1 - t) ** 2);
  });
}
