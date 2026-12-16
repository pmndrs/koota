import { Global, R, type World } from 'koota';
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
  const bodies = world.query(Velocity, R(Acceleration, Clock, Global(Time)));
  for (const [velocity, acceleration, { start, end }, { now }, { count }] of bodies.tables()) {
    for (let i = 0; i < count; i++) {
      if (end[i] !== now && start[i] !== now) continue;
      const half = ((end[i] - start[i]) * TICK) / 2;
      velocity.x[i] += acceleration.x[i] * half;
      velocity.y[i] += acceleration.y[i] * half;
      velocity.z[i] += acceleration.z[i] * half;
    }
  }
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
