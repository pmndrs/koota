import { createActions, createQuery, R } from 'koota';
import { Acceleration, Mass, Position } from '../bodies/traits';
import { Clock } from '../time/traits';
import { updateTree } from '../tree/pool';
import { withTree } from '../tree/view';
import { Drift } from './traits';
import { gravityTree, sumMass } from './tree/build';
import type { GravityView } from './tree/search';

export const gravityBodies = createQuery(Position, Mass, Acceleration, Clock);

export const gravityActions = createActions((world) => {
  const bodies = world.query(gravityBodies);

  return {
    /** Refresh positions and masses, then lend the nonempty tree to the callback. */
    refreshTree(rebuild = false, visit?: (view: GravityView) => void) {
      const tree = gravityTree(world);
      updateTree(tree, bodies.select(R(Position)), rebuild);
      withTree(tree, (view) => {
        const { pointIndex } = view.order;
        bodies.select(R(Mass)).each(({ value }, _, i) => {
          view.pointData.mass[pointIndex[i]] = value;
        });
        sumMass(view);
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
