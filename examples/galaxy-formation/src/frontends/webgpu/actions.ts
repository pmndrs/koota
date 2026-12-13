import { createActions, getEntityId } from 'koota';
import { Position } from '../../bodies/traits';
import { DarkMatter } from '../../dark-matter/traits';
import { Brightness, Frame, OrbitCamera, Sprite, WebGPURenderer } from './traits';

export const spriteActions = createActions((world) => ({
  /**
   * Gives every body a sprite. No body is spawned once the cosmos is made, so once is enough. An
   * entity's id is under 2^24, which a single precision float holds exactly.
   */
  attach: () => {
    world.add(Brightness);
    world.query(Position).add(Sprite);
    world
      .query(Position, Sprite)
      .select(Sprite)
      .eachTable(({ key }, { count, entities }) => {
        for (let row = 0; row < count; row++) {
          if (key[row] === -1) key[row] = getEntityId(entities[row]);
        }
      });
    // Dark matter gives no light of its own, so it is shown the same faint blue throughout
    world.query(Sprite, DarkMatter).eachTable(({ light, size }, { count }) => {
      for (let row = 0; row < count; row++) {
        light[row * 3] = 0.3 * 0.08;
        light[row * 3 + 1] = 0.35 * 0.08;
        light[row * 3 + 2] = 0.65 * 0.08;
        size[row] = 0.2;
      }
    });
  },

  toggleDarkMatter: () => {
    const { darkMatter } = world.get(WebGPURenderer)!.layers;
    darkMatter.visible = !darkMatter.visible;
    // Hidden dark matter skips shading, so its positions need refreshing when shown.
    world.set(Frame, { stale: true });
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
}));
