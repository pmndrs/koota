import { createActions, type TraitRecord } from 'koota';
import { Acceleration, Circle, Mass, Position, Velocity } from '../bodies/traits';
import { Repulse } from './traits';

export const repulsorActions = createActions((world) => ({
  spawnRepulsor: (position: TraitRecord<typeof Position>) =>
    world.spawn(
      Position(position),
      Circle({ radius: 160 }),
      Repulse({ force: 5, decay: 0.96, delay: 1 }),
      Velocity,
      Acceleration,
      Mass({ value: 200 })
    ),
}));
