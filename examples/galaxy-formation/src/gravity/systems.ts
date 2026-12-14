import { Global, R, type TraitRecord, type World } from 'koota';
import { Acceleration, Mass, Position } from '../bodies/traits';
import { allActive } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { gather } from '../tree/order';
import { updateTree } from '../tree/pool';
import { withTree } from '../tree/view';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { ACCURACY, SOFTENING } from './config';
import { Drift } from './traits';
import { gravityTree, sumMass } from './tree/build';
import { gravitySources } from './tree/search';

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

  const tree = gravityTree(world);
  const full = allActive(bodies.select(R(Clock)), now);
  updateTree(tree, bodies.select(R(Position)), full);
  if (total === 0) return;
  const pool = world.get(Workers);

  withTree(tree, (view) => {
    const { order, pointData } = view;
    bodies
      .select(R(Mass))
      .eachTable(({ value }, table) => gather(order, table, value, pointData.mass));
    sumMass(view);

    const sources = gravitySources(view);
    bodies
      .select(R(Position), Acceleration, R(Clock))
      .eachTable((position, acceleration, { end }, { count, offset }) => {
        let due = 0;
        for (let j = offset; j < offset + count; j++) {
          const row = order.sourceIndex[order.byTable[j]] - offset;
          if (end[row] === now) order.active[due++] = row;
        }
        run(pool, {
          kind: 'gravity',
          sources,
          position,
          acceleration,
          rows: order.active,
          count: due,
        });
      });
  });

  if (full) {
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
