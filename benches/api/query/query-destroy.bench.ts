import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait, whenSettled } from 'koota';
import { warmArchetypes } from '../../warm-archetypes';

group('destroy query matches @query @query-destroy', () => {
  const Expired = trait();
  const Position = trait({ x: 0, y: 0 });

  for (const settled of [false, true]) {
    const method = settled ? 'destroyAll with settled removal hook' : 'destroyAll';
    bench(`${method}, 512 matches`, function* () {
      warmArchetypes();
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
          if (settled) {
            world.onRemove(
              Expired,
              whenSettled(() => notifications++)
            );
          }

          const start = performance.now();
          expired.destroyAll();
          const elapsed = performance.now() - start;
          remaining = positions.length;
          world.destroy();
          return elapsed * 1e6;
        },
        snapshot: () => {
          assert.equal(remaining, 1);
          assert.equal(notifications, settled ? 1 : 0);
          return remaining;
        },
      };
    });
  }
});
