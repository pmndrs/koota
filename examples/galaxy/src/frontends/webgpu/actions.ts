import { createActions, getEntityId, Not, R, Self, type World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Position } from '../../bodies/traits';
import { OrbitCamera, Sprite, WebGPURenderer } from './traits';

/** New samples need stable keys before the next snapshot, even when time is paused. */
export function attachSprites(world: World) {
  const added = world.query(Position, Not(Sprite));
  if (!added.length) return;
  added.select(Self).each((entity) => {
    entity.add(Sprite({ key: getEntityId(entity) }));
  });
}

export const spriteActions = createActions((world) => ({
  attach: () => attachSprites(world),

  toggleDarkMatter: () => {
    const { darkMatter } = world.get(WebGPURenderer)!.layers;
    darkMatter.visible = !darkMatter.visible;
  },
}));

export const cameraActions = createActions((world) => ({
  /** Cycle in label order, including offscreen holes and skipping merged ones. */
  cycleFocus: (direction: -1 | 1) => {
    const camera = world.get(OrbitCamera)!;
    const ids: number[] = [];
    world.query(R(BlackHole)).each(({ id }) => ids.push(id));
    if (ids.length < 2) return;
    ids.sort((a, b) => a - b);
    const current = ids.indexOf(camera.focusId);
    camera.focusId = ids[(current + direction + ids.length) % ids.length];
  },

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
