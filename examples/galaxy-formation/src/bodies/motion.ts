import { R, type Entity, type World } from 'koota';
import { TICK, ticksFor } from '../time/steps';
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
  const { now } = world.get(Time)!;
  world
    .query(Velocity, R(Acceleration, Clock))
    .eachTable((velocity, acceleration, { start, end }, { count }) => {
      for (let row = 0; row < count; row++) {
        if (end[row] !== now && start[row] !== now) continue;
        const half = ((end[row] - start[row]) * TICK) / 2;
        velocity.x[row] += acceleration.x[row] * half;
        velocity.y[row] += acceleration.y[row] * half;
        velocity.z[row] += acceleration.z[row] * half;
      }
    });
}

/** Moves every body along its velocity for the time that just passed. */
export function moveBodies(world: World) {
  const { delta } = world.get(Time)!;
  world.query(Position, R(Velocity)).eachTable(({ x, y, z }, velocity, { count }) => {
    for (let row = 0; row < count; row++) {
      x[row] += velocity.x[row] * delta;
      y[row] += velocity.y[row] * delta;
      z[row] += velocity.z[row] * delta;
    }
  });
}

/**
 * Ends a body's step sooner, so a body whose motion just changed sharply gets its forces updated
 * in time, Durier & Dalla Vecchia 2012. The first half kick assumed the longer step, so the part
 * of it beyond the new end is taken back. Returns how much shorter the step became in megayears.
 */
export function shortenStep(world: World, entity: Entity, duration: number) {
  const { now } = world.get(Time)!;
  const clock = entity.get(Clock)!;
  clock.limit = Math.min(clock.limit, duration);
  let cut = 0;
  if (clock.end !== now) {
    const end = now + ticksFor(now, duration);
    if (end < clock.end) {
      cut = (clock.end - end) * TICK;
      const velocity = entity.get(Velocity)!;
      const acceleration = entity.get(Acceleration)!;
      velocity.x -= (acceleration.x * cut) / 2;
      velocity.y -= (acceleration.y * cut) / 2;
      velocity.z -= (acceleration.z * cut) / 2;
      entity.set(Velocity, velocity);
      clock.end = end;
    }
  }
  entity.set(Clock, clock);
  return cut;
}
