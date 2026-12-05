import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, R, trait, Where, type ValuePredicate } from 'koota';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';

/**
 * One unit in ten is low on health and one in sixteen of those crosses the threshold before
 * every walk. The manual walk tests every unit and is the reference for Where.
 */
group(`Where ${COUNT}, 10% match @query @query-where`, () => {
  for (const mode of ['Where', 'manual'] as const) {
    bench(mode, function* () {
      warmWalks();
      const world = createWorld();
      const Position = trait({ x: 0 });
      const Health = trait({ current: 100 });
      const isLow: ValuePredicate<typeof Health> = (health) => health.current < 10;
      const units = Array.from({ length: COUNT }, (_, i) =>
        world.spawn(Position, Health({ current: i % 10 === 0 ? 1 : 100 }))
      );
      const changing = units.filter((_, i) => i % 160 === 0);
      const walk =
        mode === 'Where'
          ? () =>
              world.query(Position, Where(Health, isLow)).each((position) => {
                position.x++;
              })
          : () =>
              world.query(Position, R(Health)).each((position, health) => {
                if (health.current < 10) position.x++;
              });
      let walks = 0;

      yield {
        bench: () => {
          walks++;
          for (const unit of changing) unit.set(Health, { current: walks % 2 === 0 ? 1 : 100 });
          walk();
        },
        snapshot: () => {
          for (let i = 0; i < COUNT; i++) {
            const expected = i % 160 === 0 ? Math.floor(walks / 2) : i % 10 === 0 ? walks : 0;
            assert.equal(units[i].get(Position)!.x, expected);
          }
          return COUNT;
        },
      };
      world.destroy();
    });
  }

  bench('threshold crossing with enter and exit subscribers', function* () {
    const world = createWorld();
    const Health = trait({ current: 100 });
    const Low = Where(Health, (health) => health.current < 25);
    const unit = world.spawn(Health);
    let events = 0;
    world.onEnter([Low], () => events++);
    world.onExit([Low], () => events++);
    let writes = 0;

    yield {
      bench: () => unit.set(Health, { current: ++writes % 2 ? 0 : 100 }),
      snapshot: () => {
        assert.equal(events, writes);
        return events / writes;
      },
    };
    world.destroy();
  });
});
