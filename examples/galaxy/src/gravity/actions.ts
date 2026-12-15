import { createActions, createQuery, R } from 'koota';
import { Acceleration, Mass, Position } from '../bodies/traits';
import { Clock } from '../time/traits';
import { updateTree } from '../tree/pool';
import { withTree } from '../tree/view';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { Drift } from './traits';
import { gravityTree, orderBranches } from './tree/build';
import { refit, type RefitWork } from './tree/refit';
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
        bodies.select(R(Mass)).eachTable(({ value }, { offset, count }) => {
          for (let row = 0; row < count; row++) sorted[order.pointIndex[offset + row]] = value[row];
        });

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
        run(world.get(Workers), work);
        // Only the ancestors shared by multiple branches need to wait for all workers.
        refit(work, nodeData.batchEnd[batches - 1], state.nodeCount);
        visit?.(view);
      });
    },

    /** Measure the residual acceleration in table order after a full gravity solve. */
    measureDrift() {
      const sum = { x: 0, y: 0, z: 0, mass: 0 };
      bodies.select(R(Mass, Acceleration)).each(({ value }, acceleration) => {
        sum.x += acceleration.x * value;
        sum.y += acceleration.y * value;
        sum.z += acceleration.z * value;
        sum.mass += value;
      });
      if (sum.mass > 0) {
        world.set(Drift, { x: sum.x / sum.mass, y: sum.y / sum.mass, z: sum.z / sum.mass });
      }
    },
  };
});
