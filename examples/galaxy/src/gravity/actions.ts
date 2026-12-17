import { createActions, createQuery, R } from 'koota';
import { Acceleration, Mass, Position } from '../bodies/traits';
import { Clock } from '../time/traits';
import { updateTree } from '../tree/pool';
import { withTree } from '../tree/view';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { Drift } from './traits';
import { gravityTree, orderBranches } from './tree/build';
import { refit, refitBranches, type RefitWork } from './tree/refit';
import type { GravityView } from './tree/search';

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
