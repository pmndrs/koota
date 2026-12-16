import { type Cursor, Global, R, type ReadonlyCursor, type World } from 'koota';
import { Acceleration, Position } from '../bodies/traits';
import { timeActions } from '../time/actions';
import { Clock, Time } from '../time/traits';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { gravityActions, gravityBodies } from './actions';
import { ACCURACY, SOFTENING } from './config';
import { Drift } from './traits';
import { gravitySources } from './tree/search';

/** Every body contributes mass. Only bodies whose step ends now receive a new acceleration. */
export function updateGravity(world: World) {
  const bodies = world.query(gravityBodies);
  const gravity = gravityActions(world);
  const full = timeActions(world).allActive(bodies);

  gravity.refreshTree(full, (view) => {
    // Keep nearby targets together while workers write directly to each body's table.
    const { byTable, sourceIndex, active: rows } = view.order;
    const pool = world.get(Workers);
    const sources = gravitySources(view);
    const pulled = bodies.select(R(Position), Acceleration, R(Clock, Global(Time)));
    for (const [position, acceleration, { end }, { now }, table] of pulled.tables()) {
      const { offset } = table;
      let count = 0;
      for (let i = offset; i < offset + table.count; i++) {
        const row = sourceIndex[byTable[i]] - offset;
        if (end[row] === now) rows[count++] = row;
      }
      if (count) run(pool, { kind: 'gravity', sources, position, acceleration, rows, count });
    }
  });
  if (bodies.length === 0) return;

  // Distant groups pull as one mass, so forces may not cancel. Reuse the last full step's drift.
  if (full) gravity.measureDrift();

  bodies.select(Acceleration, Clock, R(Global(Time), Global(Drift))).each(settle);
}

// Takes the drift out of a new acceleration and limits the next step by how fast the body falls
function settle(
  acceleration: Cursor<typeof Acceleration>,
  clock: Cursor<typeof Clock>,
  { now }: ReadonlyCursor<typeof Time>,
  drift: ReadonlyCursor<typeof Drift>
) {
  if (clock.end !== now) return;
  acceleration.x -= drift.x;
  acceleration.y -= drift.y;
  acceleration.z -= drift.z;
  const fall = Math.hypot(acceleration.x, acceleration.y, acceleration.z);
  clock.limit = Math.min(clock.limit, Math.sqrt((2 * ACCURACY * SOFTENING) / fall));
}
