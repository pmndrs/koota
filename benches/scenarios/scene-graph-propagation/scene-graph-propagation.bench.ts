import { bench, group } from '@pmndrs/labs';
import { COUNT } from '../../size.ts';
import { createSceneGraphContext } from './create-scene-graph-bench.ts';
import { createSchedule } from './systems/schedule.ts';

/**
 * Hot and steady, reached through a hierarchy: many mutations and few structural changes.
 *
 * Passes values down a synthetic hierarchy, as a scene graph does. A frame changes one node in a
 * hundred, walks up from each to add up its ancestors, then writes the new totals to everything
 * below it. Children are found through an exclusive relation.
 */
group(`scene graph propagation ${COUNT} @scene @graph @relation @hot @steady`, () => {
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
