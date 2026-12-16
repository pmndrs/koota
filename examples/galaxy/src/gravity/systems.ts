import { Global, R, type World } from 'koota';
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

  const falling = bodies.select(Acceleration, Clock, R(Global(Time), Global(Drift)));
  for (const [{ x, y, z }, { end, limit }, { now }, drift, { count }] of falling.tables()) {
    for (let i = 0; i < count; i++) {
      if (end[i] !== now) continue;
      x[i] -= drift.x;
      y[i] -= drift.y;
      z[i] -= drift.z;
      const fall = Math.hypot(x[i], y[i], z[i]);
      limit[i] = Math.min(limit[i], Math.sqrt((2 * ACCURACY * SOFTENING) / fall));
    }
  }
}
