import { bench, group } from '@pmndrs/labs';
import { COUNT } from '../../size.ts';
import { createSceneGraphContext } from './create-scene-graph-bench.ts';
import { createSchedule } from './systems/schedule.ts';

/**
 * Hot and steady, reached through a hierarchy: many mutations and few structural changes.
 *
 * Benchmarks scene-graph-style value propagation over a large synthetic hierarchy:
 * each iteration dirties a small subset of nodes, walks up to collect ancestor state,
 * then propagates updated totals down through descendants using different child storage strategies.
 *
 * Each variant runs in an isolated worker process.
 */
group(`scene graph propagation ${COUNT} @scene @graph @relation @hot @steady`, () => {
  bench(function* () {
    const ctx = createSceneGraphContext('child-of-exclusive');
    const schedule = createSchedule(ctx);

    yield {
      bench: () => schedule.run({ world: ctx.world }),
      snapshot: ctx.snapshot,
    };

    ctx.world.destroy();
  });
});
