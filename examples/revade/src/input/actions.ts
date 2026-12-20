import { createActions, type TraitRecord } from 'koota';
import { Controls } from './traits';

export const inputActions = createActions((world) => ({
  set: ({ x, y, firing }: TraitRecord<typeof Controls>) => {
    const length = Math.max(1, Math.hypot(x, y));
    world.set(Controls, { x: x / length, y: y / length, firing });
  },
}));
