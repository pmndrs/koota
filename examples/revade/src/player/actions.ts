import { createActions, type TraitRecord } from 'koota';
import { Movement, Transform } from '../motion/traits';
import { Gun, IsPlayer, Name } from './traits';

export const playerActions = createActions((world) => ({
  spawn: (transform?: Partial<TraitRecord<typeof Transform>>) =>
    world.spawn(
      Name('player'),
      IsPlayer,
      Gun,
      Transform(transform),
      Movement({ maxSpeed: 50, damping: 0.99, thrust: 2 })
    ),
}));
