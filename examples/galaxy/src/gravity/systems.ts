import { type Cursor, Global, R, type ReadonlyCursor, type World } from 'koota';
import { Acceleration, Position } from '../bodies/traits';
import { timeActions } from '../time/actions';
import { Active, Clock, Time } from '../time/traits';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { gravityActions, gravityBodies } from './actions';
import { ACCURACY, SOFTENING } from './config';
import { solveGravity } from './forces';
import { Drift } from './traits';
import { gravitySources } from './tree/search';

/** Every body contributes mass. Only bodies whose step ends now receive a new acceleration. */
export function updateGravity(world: World) {
  const bodies = world.query(gravityBodies);
  const gravity = gravityActions(world);
  const full = timeActions(world).allActive(bodies);

  gravity.refreshTree(full, (view) => {
    // Workers read and write each body's table directly, so a table's due rows are the work.
    const { active: rows } = view.order;
    const pool = world.get(Workers);
    const sources = gravitySources(view);
    const pulled = bodies.select(R(Position), Acceleration, R(Clock, Global(Time)));
    for (const [position, acceleration, { end }, { now }, table] of pulled.tables()) {
      let count = 0;
      for (let row = 0; row < table.count; row++) if (end[row] === now) rows[count++] = row;
      if (!count) continue;
      run(pool, { kind: 'gravity', sources, position, acceleration, rows, count }, solveGravity);
    }
  });
  if (bodies.length === 0) return;

  // Distant groups pull as one mass, so forces may not cancel. Reuse the last full step's drift.
  if (full) gravity.measureDrift();

  world
    .query(Active, ...gravityBodies.parameters)
    .select(Acceleration, Clock, R(Global(Drift)))
    .each(settle);
}

// Takes the drift out of a new acceleration and limits the next step by how fast the body falls
function settle(
  acceleration: Cursor<typeof Acceleration>,
  clock: Cursor<typeof Clock>,
  drift: ReadonlyCursor<typeof Drift>
) {
  acceleration.x -= drift.x;
  acceleration.y -= drift.y;
  acceleration.z -= drift.z;
  const fall = Math.hypot(acceleration.x, acceleration.y, acceleration.z);
  clock.limit = Math.min(clock.limit, Math.sqrt((2 * ACCURACY * SOFTENING) / fall));
}
