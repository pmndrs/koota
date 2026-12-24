import { type Cursor, Global, R, type ReadonlyCursor, system } from 'koota';
import { Acceleration } from '../bodies/traits';
import { timeActions } from '../time/actions';
import { Active, Clock } from '../time/traits';
import { gravityActions, gravityBodies } from './actions';
import { ACCURACY, SOFTENING } from './config';
import { Drift } from './traits';

/** Every body contributes mass. Only bodies whose step ends now receive a new acceleration. */
export const updateGravity = system((world) => {
  const bodies = world.query(gravityBodies);
  const gravity = gravityActions(world);
  const full = timeActions(world).allActive(bodies);

  gravity.refreshTree(full, gravity.pullActive);
  if (bodies.length === 0) return;

  // Distant groups pull as one mass, so forces may not cancel. Reuse the last full step's drift.
  if (full) gravity.measureDrift();

  world
    .query(Active, ...gravityBodies.parameters)
    .select(Acceleration, Clock, R(Global(Drift)))
    .each(settle);
});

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
