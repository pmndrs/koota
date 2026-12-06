import type { World } from 'koota';
import { Acceleration, Circle, Mass, Position, Velocity } from '../bodies/traits';
import { Repulse } from './traits';

export function spawnRepulsor(world: World, position: { x: number; y: number }) {
  return world.spawn(
    Position(position),
    Circle({ radius: 160 }),
    Repulse({ force: 5, decay: 0.96, delay: 1 }),
    Velocity,
    Acceleration,
    Mass({ value: 200 })
  );
}
