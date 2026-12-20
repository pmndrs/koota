import { createActions, type TraitRecord } from 'koota';
import { Controls, Look } from './traits';

export const inputActions = createActions((world) => ({
  set: ({ x, y, jump }: TraitRecord<typeof Controls>) => {
    // Prevent faster diagonal movement.
    const length = Math.max(1, Math.hypot(x, y));
    world.set(Controls, { x: x / length, y: y / length, jump });
  },
  // Turns add up until the next tick.
  turn: (yaw: number, pitch: number) => {
    const look = world.get(Look)!;
    world.set(Look, { yaw: look.yaw + yaw, pitch: look.pitch + pitch });
  },
  zoom: (amount: number) => {
    world.set(Look, { zoom: world.get(Look)!.zoom + amount });
  },
}));
