import { createActions } from 'koota';
import { Acceleration, Circle, Mass, Position, Velocity } from '../bodies/traits';
import { Repulse } from './traits';

export const repulsorActions = createActions((world) => ({
  spawn: ({ x, y }: { x: number; y: number }) =>
    world.spawn(
      Position({ xy: [x, y] }),
      Circle({ radius: 160 }),
      Repulse({ force: 5, decay: 0.96, delay: 1 }),
      Velocity,
      Acceleration,
      Mass({ value: 200 })
    ),
}));
