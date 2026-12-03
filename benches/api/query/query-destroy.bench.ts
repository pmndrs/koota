import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait, whenSettled } from 'koota';
import { warmTraits } from '../../warm-traits';

group('destroy query matches @query @query-destroy', () => {
  const Expired = trait();
  const Position = trait({ x: 0, y: 0 });
  const Visible = trait();

  for (const method of [
    'destroyAll',
    'forEach',
    'destroyAll with settled removal hook',
    'destroyAll with sparse overlap',
  ] as const) {
    bench(`${method}, 512 matches`, function* () {
      warmTraits();
      let remaining = 0;
      let notifications = 0;
      yield {
        heap: false,
        manual: () => {
          const world = createWorld();
          for (let i = 0; i < 512; i++) {
            const entity = world.spawn(Expired, Position);
            if (method === 'destroyAll with sparse overlap' && i % 32 === 0) {
              entity.add(Visible);
              world.spawn(Visible);
            }
          }
          world.spawn(Position);
          const expired = world.query(Expired);
          const survivors = world.query(
            method === 'destroyAll with sparse overlap' ? Visible : Position
          );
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
          remaining = survivors.length;
          world.destroy();
          return elapsed * 1e6;
        },
        snapshot: () => {
          assert.equal(remaining, method === 'destroyAll with sparse overlap' ? 16 : 1);
          assert.equal(notifications, method === 'destroyAll with settled removal hook' ? 1 : 0);
          return remaining;
        },
      };
    });
  }
});
