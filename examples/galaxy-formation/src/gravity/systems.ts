import { Global, R, type TraitRecord, type World } from 'koota';
import { Acceleration, Mass, Position } from '../bodies/traits';
import { Clock, Time } from '../time/traits';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { ACCURACY, SOFTENING } from './config';
import { Drift } from './traits';
import { addBodies, gravityTree, resizeBodies, updateBodyTree } from './tree/build';
import { gravitySources } from './tree/search';
import { GravityTargets } from './tree/traits';

// The pull on all the bodies together. The walk's callback is created once and sums into an
// object, which lets the walk run without a check or an allocation at each body
const sum = { x: 0, y: 0, z: 0, mass: 0 };
const addPull = (
  mass: Readonly<TraitRecord<typeof Mass>>,
  acceleration: Readonly<TraitRecord<typeof Acceleration>>
) => {
  sum.x += acceleration.x * mass.value;
  sum.y += acceleration.y * mass.value;
  sum.z += acceleration.z * mass.value;
  sum.mass += mass.value;
};

/**
 * Every body pulls on every other, dark matter, gas, stars and black holes alike, and the bodies
 * whose step ends now feel it. A far node pulls on a body without the body pulling back on each of
 * its masses, so the pulls do not cancel exactly and the whole system would slowly drift. When
 * every body is active the leftover is measured, and it is taken back from every pull.
 */
export function updateGravity(world: World) {
  const bodies = world.query(Position, Mass, Acceleration, Clock);
  const total = bodies.length;
  const { now } = world.get(Time)!;

  // The tree takes each table's columns as they are, and its points keep the order of the walk
  const gravity = gravityTree(world);
  resizeBodies(gravity, total);
  let active = 0;
  bodies.select(R(Position, Mass, Clock)).eachTable((position, mass, { end }, table) => {
    addBodies(gravity, position, mass, table);
    let due = 0;
    for (let row = 0; row < table.count; row++) if (end[row] === now) due++;
    active += due;
  });
  // The tree is built again when every body is active, and refit to where they moved between
  updateBodyTree(gravity, active === total, (tree) => {
    const pool = world.get(Workers);
    const sources = gravitySources(tree);
    const { spatialRows } = gravity.spatial;
    const { rows: activeRows } = gravity.entity.get(GravityTargets)!;
    bodies
      .select(R(Position), Acceleration, R(Clock))
      .eachTable((position, acceleration, { end }, { count, offset }) => {
        let due = 0;
        for (let n = offset; n < offset + count; n++) {
          const row = spatialRows[n];
          if (end[row] === now) activeRows[due++] = row;
        }
        run(pool, { kind: 'gravity', sources, position, acceleration, rows: activeRows, count: due });
      });
  });

  if (total === 0) return;
  if (active === total) {
    // Sum in table order to keep floating point rounding in the drift correction reproducible.
    sum.x = sum.y = sum.z = sum.mass = 0;
    bodies.select(R(Mass, Acceleration)).each(addPull);
    world.set(Drift, { x: sum.x / sum.mass, y: sum.y / sum.mass, z: sum.z / sum.mass });
  }

  bodies
    .select(Acceleration, Clock, R(Global(Time), Global(Drift)))
    .each((acceleration, clock, time, drift) => {
      if (clock.end !== time.now) return;
      acceleration.x -= drift.x;
      acceleration.y -= drift.y;
      acceleration.z -= drift.z;
      // No body may fall more than a small share of the softening in one step
      const fall = Math.hypot(acceleration.x, acceleration.y, acceleration.z);
      clock.limit = Math.min(clock.limit, Math.sqrt((2 * ACCURACY * SOFTENING) / fall));
    });
}
