import { type Cursor, Global, R, type ReadonlyCursor, type World } from 'koota';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { Acceleration, Position, Velocity } from './traits';

// Bodies move with the kick-drift-kick leapfrog. Each body takes half its step of acceleration,
// every body drifts with its velocity, then the forces at the new positions give the second half
// kick. It keeps orbits from drifting in energy the way a plain Euler step does. A body's second
// half kick and the first of its next step both fall at the end of its step.

/**
 * Applies half a step of acceleration to each body whose step ends or starts now. Called once
 * after the forces, to finish the steps that ended, and once after new steps are assigned, to
 * start them.
 */
export function kickBodies(world: World) {
  world.query(Velocity, R(Acceleration, Clock, Global(Time))).each(kick);
}

// A walk's callback is created once and reads only what it is passed and imports, which lets the
// walk run it nearly as fast as a loop over the columns
function kick(
  velocity: Cursor<typeof Velocity>,
  acceleration: ReadonlyCursor<typeof Acceleration>,
  { start, end }: ReadonlyCursor<typeof Clock>,
  { now }: ReadonlyCursor<typeof Time>
) {
  if (end !== now && start !== now) return;
  const half = ((end - start) * TICK) / 2;
  velocity.x += acceleration.x * half;
  velocity.y += acceleration.y * half;
  velocity.z += acceleration.z * half;
}

function drift(position: Float64Array, velocity: ArrayLike<number>, delta: number, count: number) {
  for (let i = 0; i < count; i++) position[i] += velocity[i] * delta;
}

/** Moves every body along its velocity for the time that just passed. */
export function moveBodies(world: World) {
  const bodies = world.query(Position, R(Velocity, Global(Time)));
  for (const [position, velocity, { delta }, { count }] of bodies.tables()) {
    drift(position.x, velocity.x, delta, count);
    drift(position.y, velocity.y, delta, count);
    drift(position.z, velocity.z, delta, count);
  }
}
