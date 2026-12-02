import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, relation, trait } from 'koota';
import { warmTraits } from '../../warm-traits';

group('world destruction @world @world-destroy', () => {
  const Position = trait({ x: 0, y: 0 });
  const Visible = trait();
  const ChildOf = relation({ exclusive: true, autoDestroy: 'source' });

  for (const count of [32, 512]) {
    bench(`destroy ${count} entities`, function* () {
      warmTraits();
      let remaining = 0;
      yield {
        heap: false,
        manual: () => {
          const world = createWorld();
          const parent = world.spawn(Position, Visible);
          const child = ChildOf(parent);
          for (let i = 1; i < count; i++) world.spawn(Position, Visible, child);
          const visible = world.query(Position, Visible);
          world.query(ChildOf('*'));

          const start = performance.now();
          world.destroy();
          const elapsed = performance.now() - start;
          remaining = visible.length;
          return elapsed * 1e6;
        },
        snapshot: () => {
          assert.equal(remaining, 0);
          return remaining;
        },
      };
    });
  }
});
