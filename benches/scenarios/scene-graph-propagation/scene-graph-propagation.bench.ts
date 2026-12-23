import { bench, group } from '@pmndrs/labs';
import { COUNT } from '../../size.ts';
import { createSceneGraphContext } from './create-scene-graph-bench.ts';
import { createSchedule } from './systems/schedule.ts';

/**
 * Sparse updates through a deep tree.
 *
 * Dimensions: light and cold data, uniform and steady traits, one parent that is fixed,
 * headless.
 * Axes tested: none on its own. It is the only scenario that finds its work by change tracking.
 *
 * Passes values down a synthetic hierarchy, as a scene graph does. A frame changes one node in a
 * hundred, walks up from each to add up its ancestors, then writes the new totals to everything
 * below it. Children are found through an exclusive relation.
 */
group(`scene graph propagation ${COUNT} @scene @graph @relation @steady`, () => {
  bench('frame', function* () {
    const ctx = createSceneGraphContext();
    const schedule = createSchedule(ctx);

    yield {
      bench: () => schedule.run({ world: ctx.world }),
      snapshot: ctx.snapshot,
    };

    ctx.world.destroy();
  });
});
