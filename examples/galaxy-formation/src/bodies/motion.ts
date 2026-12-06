import type { World } from 'koota';
import { Time } from '../shared';
import { Position, Velocity, type VectorColumns } from './traits';

const step = { delta: 0 };

function drift(position: VectorColumns, velocity: VectorColumns, row: number) {
  position.x[row] += velocity.x[row] * step.delta;
  position.y[row] += velocity.y[row] * step.delta;
  position.z[row] += velocity.z[row] * step.delta;
}

export function moveBodies(world: World) {
  step.delta = world.get(Time)!.delta;
  world.query(Position, Velocity).eachRow(drift);
}
