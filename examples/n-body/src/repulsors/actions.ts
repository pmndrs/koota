import { createActions } from 'koota';
import { Circle, Mass, Position, Velocity } from '../bodies/traits';
import { Repulsor } from './traits';

export const repulsorActions = createActions((world) => ({
  spawn: ({ x, y }: { x: number; y: number }) =>
    world.spawn(
      Position({ x, y }),
      Velocity,
      Mass({ value: 200 }),
      Circle({ radius: 160 }),
      Repulsor({ force: 50000, decay: 0.96, delay: 1 })
    ),
}));
