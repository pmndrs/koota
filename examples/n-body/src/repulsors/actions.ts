import { createActions } from 'koota';
import { Body } from '../bodies/traits';
import { Repulse } from './traits';

export const repulsorActions = createActions((world) => ({
  spawn: ({ x, y }: { x: number; y: number }) =>
    world.spawn(
      Body({ position: [x, y], radius: 160, mass: 200 }),
      Repulse({ force: 5, decay: 0.96, delay: 1 })
    ),
}));
