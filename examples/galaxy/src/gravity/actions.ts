import { createActions, createQuery, type Entity, Global, R } from 'koota';
import { Acceleration, Mass, Position } from '../bodies/traits';
import { Clock, Time } from '../time/traits';
import { slotOf } from '../tree/order';
import { updateTree } from '../tree/pool';
import { withTree } from '../tree/view';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { OPENING_ANGLE, SOFTENING } from './config';
import { solveGravity } from './forces';
import { Drift } from './traits';
import { gravityTree, orderBranches } from './tree/build';
import { refit, refitBranches, type RefitWork } from './tree/refit';
import { gravitySources, type GravityView, potentialAt } from './tree/search';

export const gravityBodies = createQuery(Position, Mass, Acceleration, Clock);

export const gravityActions = createActions((world) => {
  const bodies = world.query(gravityBodies);
  let batches = 0;

  return {
    /** Refresh positions and masses, then lend the nonempty tree to the callback. */
    refreshTree(rebuild = false, visit?: (view: GravityView) => void) {
      const tree = gravityTree(world);
      const built = updateTree(tree, bodies.select(R(Position)), rebuild);
      withTree(tree, (view) => {
        const { points, nodes, nodeData, pointData, order, state } = view;
        const sorted = pointData.mass;
        for (const [{ value }, { count }, offset] of bodies.select(R(Mass)).tables()) {
          for (let row = 0; row < count; row++) sorted[order.pointIndex[offset + row]] = value[row];
        }

        if (built || !batches) batches = orderBranches(view);
        const work: RefitWork = {
          kind: 'refit',
          points,
          nodes,
          nodeData,
          sorted,
          sourceIndex: order.sourceIndex,
          count: batches,
        };
        run(world.get(Workers), work, refitBranches);
        // Only the ancestors shared by multiple branches need to wait for all workers.
        refit(work, nodeData.batchEnd[batches - 1], state.nodeCount);
        visit?.(view);
      });
    },

    /** Give the workers the due rows of each table so they can write accelerations in place. */
    pullActive: (view: GravityView) => {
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
    },

    /** Correct the tree potential for the moving body and each target using the same mass sample. */
    withPotential(moving: Entity, visit: (at: (body: Entity) => number) => void) {
      withTree(gravityTree(world), (view) => {
        const skip = slotOf(view, moving);
        if (skip < 0) return;
        const { x, y, z } = view.points;
        const { mass } = view.pointData;
        visit((body) => {
          const i = slotOf(view, body);
          if (i < 0) return Infinity;
          const potential = potentialAt(view, x[i], y[i], z[i], OPENING_ANGLE, SOFTENING);
          const own = mass[i] / SOFTENING;
          if (i === skip) return potential + own;
          const distance = Math.hypot(x[i] - x[skip], y[i] - y[skip], z[i] - z[skip], SOFTENING);
          return potential + own + mass[skip] / distance;
        });
      });
    },

    /** Measure the residual acceleration in table order after a full gravity solve. */
    measureDrift() {
      let x = 0;
      let y = 0;
      let z = 0;
      let mass = 0;
      const pulled = bodies.select(R(Mass, Acceleration));
      for (const [{ value }, acceleration, { count }] of pulled.tables()) {
        for (let i = 0; i < count; i++) {
          x += acceleration.x[i] * value[i];
          y += acceleration.y[i] * value[i];
          z += acceleration.z[i] * value[i];
          mass += value[i];
        }
      }
      if (mass > 0) world.set(Drift, { x: x / mass, y: y / mass, z: z / mass });
    },
  };
});
