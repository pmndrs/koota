import { bench, group } from '@pmndrs/labs';
import { COUNT } from '../../size.ts';
import { createSceneGraphContext } from './create-scene-graph-bench.ts';
import { createSchedule } from './systems/schedule.ts';

/**
 * A sparse edit should pay for finding the changed nodes, walking their ancestors and
 * updating the affected subtrees. Untouched branches should add little work.
 *
 * Dimensions: light and cold data, uniform and steady traits, one parent that is fixed,
 * headless.
 * Axes tested: the share of nodes changed, from 1% to 10% on the same tree.
 *
 * For each node found by Changed, the system walks up to sum its ancestors and passes the total
 * down to its descendants. Two edits can visit the same subtree.
 */
for (const [title, dirtyFraction] of [
  [`scene graph propagation ${COUNT}`, 0.01],
  [`scene graph propagation ${COUNT}, 10% dirty`, 0.1],
] as const) {
  group(`${title} @scene @graph @relation @steady`, () => {
    bench('frame', function* () {
      const ctx = createSceneGraphContext(dirtyFraction);
      const schedule = createSchedule(ctx);

      yield {
        bench: () => schedule.run({ world: ctx.world }),
        snapshot: ctx.snapshot,
      };

      ctx.world.destroy();
    });
  });
}
