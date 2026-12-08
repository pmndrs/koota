import type { Entity, World } from 'koota';
import { isActive, TICK, ticksFor } from '../time/steps';
import { Clock, type ClockColumns, Time } from '../time/traits';
import { Acceleration, Position, Velocity, type VectorColumns } from './traits';

// Bodies move with the kick-drift-kick leapfrog. Each body takes half its step of acceleration,
// every body drifts with its velocity, then the forces at the new positions give the second half
// kick. It keeps orbits from drifting in energy the way a plain Euler step does. A body's second
// half kick and the first of its next step both fall at the end of its step.

const walk = { now: 0, delta: 0 };

function kickBody(
  velocity: VectorColumns,
  acceleration: VectorColumns,
  clock: ClockColumns,
  row: number
) {
  if (clock.end[row] !== walk.now && clock.start[row] !== walk.now) return;
  const half = ((clock.end[row] - clock.start[row]) * TICK) / 2;
  velocity.x[row] += acceleration.x[row] * half;
  velocity.y[row] += acceleration.y[row] * half;
  velocity.z[row] += acceleration.z[row] * half;
}

function drift(position: VectorColumns, velocity: VectorColumns, row: number) {
  position.x[row] += velocity.x[row] * walk.delta;
  position.y[row] += velocity.y[row] * walk.delta;
  position.z[row] += velocity.z[row] * walk.delta;
}

/**
 * Applies half a step of acceleration to each body whose step ends or starts now. Called once
 * after the forces, to finish the steps that ended, and once after new steps are assigned, to
 * start them.
 */
export function kickBodies(world: World) {
  walk.now = world.get(Time)!.now;
  world.query(Velocity, Acceleration, Clock).eachRow(kickBody);
}

/** Moves every body along its velocity for the time that just passed. */
export function moveBodies(world: World) {
  walk.delta = world.get(Time)!.delta;
  world.query(Position, Velocity).eachRow(drift);
}

/**
 * Ends a body's step sooner, so a body whose motion just changed sharply gets its forces updated
 * in time, Durier & Dalla Vecchia 2012. The first half kick assumed the longer step, so the part
 * of it beyond the new end is taken back. Returns how much shorter the step became in megayears.
 */
export function shortenStep(world: World, entity: Entity, duration: number) {
  const now = world.get(Time)!.now;
  const clock = entity.get(Clock)!;
  clock.limit = Math.min(clock.limit, duration);
  let cut = 0;
  if (!isActive(clock, now)) {
    const end = now + ticksFor(now, duration);
    if (end < clock.end) {
      cut = (clock.end - end) * TICK;
      const velocity = entity.get(Velocity)!;
      const acceleration = entity.get(Acceleration)!;
      entity.set(Velocity, {
        x: velocity.x - (acceleration.x * cut) / 2,
        y: velocity.y - (acceleration.y * cut) / 2,
        z: velocity.z - (acceleration.z * cut) / 2,
      });
      clock.end = end;
    }
  }
  entity.set(Clock, clock);
  return cut;
}
