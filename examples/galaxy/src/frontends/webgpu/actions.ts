import { createActions, getEntityId, Self } from 'koota';
import { vec3 } from 'math/view';
import { Position } from '../../bodies/traits';
import { Gas } from '../../gas/traits';
import { DarkMatter } from '../../halo/traits';
import { Star } from '../../stars/traits';
import { OrbitCamera, Sprite, WebGPURenderer } from './traits';

export const spriteActions = createActions((world) => ({
  /**
   * Gives every body a sprite. No body is spawned once the cosmos is made, so once is enough. An
   * entity's id is under 2^24, which a single precision float holds exactly.
   */
  attach: () => {
    // Star is added before the batch sheds Gas. Keep its last kernel even between snapshots.
    world.onAdd(Star, (entity) => {
      const gas = entity.get(Gas);
      if (gas && entity.has(Sprite)) entity.set(Sprite, { birthRadius: gas.smoothing });
    });
    world.query(Position).add(Sprite);
    world
      .query(Position, Sprite)
      .select(Sprite, Self)
      .each((sprite, entity) => {
        if (sprite.key === -1) sprite.key = getEntityId(entity);
      });
    // Dark matter gives no light of its own, so it is shown the same faint blue throughout
    world.query(Sprite, DarkMatter).each((sprite) => {
      vec3.set(sprite.light, 0.3 * 0.08, 0.35 * 0.08, 0.65 * 0.08);
      sprite.size = 0.2;
    });
  },

  toggleDarkMatter: () => {
    const { darkMatter } = world.get(WebGPURenderer)!.layers;
    darkMatter.visible = !darkMatter.visible;
  },
}));

export const cameraActions = createActions((world) => ({
  /** Horizontal and vertical orbit angles in radians. */
  turn: (theta: number, phi: number) => {
    const { spin } = world.get(OrbitCamera)!;
    spin.theta += theta;
    spin.phi += phi;
  },

  /** A change in the logarithm of the viewing distance. Reversing cancels the previous zoom. */
  zoom: (amount: number) => {
    const { spin } = world.get(OrbitCamera)!;
    if (spin.wheel * amount < 0) spin.wheel = 0;
    spin.wheel += amount;
  },

  setZoomDirection: (direction: number) => {
    world.get(OrbitCamera)!.zooming = direction;
  },

  /** Jump to an absolute zoom level, from zero at the widest view to one at the closest. */
  zoomTo: (level: number) => {
    world.get(OrbitCamera)!.zoomLevel = level;
  },
}));
