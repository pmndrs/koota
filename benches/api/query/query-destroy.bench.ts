import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait, whenSettled } from 'koota';
import { warmTraits } from '../../warm-traits';

group('destroy query matches @query @query-destroy', () => {
  const Expired = trait();
  const Position = trait({ x: 0, y: 0 });

  for (const method of ['destroyAll', 'forEach', 'destroyAll with settled removal hook'] as const) {
    bench(`${method}, 512 matches`, function* () {
      warmTraits();
      let remaining = 0;
      let notifications = 0;
      yield {
        heap: false,
        manual: () => {
          const world = createWorld();
          for (let i = 0; i < 512; i++) world.spawn(Expired, Position);
          world.spawn(Position);
          const expired = world.query(Expired);
          const positions = world.query(Position);
          notifications = 0;
          if (method === 'destroyAll with settled removal hook') {
            world.onRemove(
              Expired,
              whenSettled(() => notifications++)
            );
          }
          const start = performance.now();
          if (method === 'forEach') expired.forEach((entity) => entity.destroy());
          else expired.destroyAll();
          const elapsed = performance.now() - start;
          remaining = positions.length;
          world.destroy();
          return elapsed * 1e6;
        },
        snapshot: () => {
          assert.equal(remaining, 1);
          assert.equal(notifications, method === 'destroyAll with settled removal hook' ? 1 : 0);
          return remaining;
        },
      };
    });
  }
});
