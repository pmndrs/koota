import { R, type World } from 'koota';
import { Acceleration, Mass, Position } from '../bodies/traits';
import { Clock, Time } from '../time/traits';
import { G } from '../units';
import { ACCURACY, OPENING_ANGLE, SOFTENING } from './config';
import { Drift, GravityTree } from './traits';
import { addBodies, pullAt, resizeBodies, updateBodyTree } from './tree';

/**
 * Every body pulls on every other, dark matter, gas, stars and black holes alike, and the bodies
 * whose step ends now feel it. A far node pulls on a body without the body pulling back on each of
 * its masses, so the pulls do not cancel exactly and the whole system would slowly drift. When
 * every body is active the leftover is measured, and it is taken back from every pull.
 */
export function updateGravity(world: World) {
  const bodies = world.query(Position, Mass, Acceleration, Clock);
  const total = bodies.length;
  if (total === 0) return;
  const { now } = world.get(Time)!;

  // The tree takes each table's columns as they are, and its points keep the order of the walk
  const gravity = world.get(GravityTree)!;
  resizeBodies(gravity, total);
  let active = 0;
  bodies.select(R(Position, Mass, Clock)).eachTable((position, mass, { end }, table) => {
    addBodies(gravity, position, mass, table);
    let due = 0;
    for (let row = 0; row < table.count; row++) if (end[row] === now) due++;
    active += due;
  });
  // The tree is built again when every body is active, and refit to where they moved between
  updateBodyTree(gravity, active === total);

  const { spatialRows } = gravity.tree;
  const pull = { x: 0, y: 0, z: 0 };
  bodies
    .select(R(Position), Acceleration, R(Clock))
    .eachTable((position, acceleration, { end }, { count, offset }) => {
      for (let n = offset; n < offset + count; n++) {
        const row = spatialRows[n];
        if (end[row] !== now) continue;
        pullAt(
          gravity,
          position.x[row],
          position.y[row],
          position.z[row],
          OPENING_ANGLE,
          SOFTENING,
          pull
        );
        acceleration.x[row] = G * pull.x;
        acceleration.y[row] = G * pull.y;
        acceleration.z[row] = G * pull.z;
      }
    });

  if (active === total) {
    // Sum in table order to keep floating point rounding in the drift correction reproducible.
    const sum = { x: 0, y: 0, z: 0, mass: 0 };
    bodies.select(R(Mass, Acceleration)).eachTable((mass, acceleration, { count }) => {
      for (let row = 0; row < count; row++) {
        const m = mass.value[row];
        sum.x += acceleration.x[row] * m;
        sum.y += acceleration.y[row] * m;
        sum.z += acceleration.z[row] * m;
        sum.mass += m;
      }
    });
    world.set(Drift, { x: sum.x / sum.mass, y: sum.y / sum.mass, z: sum.z / sum.mass });
  }
  const drift = world.get(Drift)!;

  bodies.select(Acceleration, Clock).eachTable((acceleration, { end, limit }, { count }) => {
    for (let row = 0; row < count; row++) {
      if (end[row] !== now) continue;
      acceleration.x[row] -= drift.x;
      acceleration.y[row] -= drift.y;
      acceleration.z[row] -= drift.z;
      // No body may fall more than a small share of the softening in one step
      const fall = Math.hypot(acceleration.x[row], acceleration.y[row], acceleration.z[row]);
      limit[row] = Math.min(limit[row], Math.sqrt((2 * ACCURACY * SOFTENING) / fall));
    }
  });
}
