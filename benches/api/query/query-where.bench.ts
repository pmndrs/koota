import assert from 'node:assert/strict';
import { bench, group } from '@pmndrs/labs';
import { createWorld, Or, relation, trait, Where, type Entity, type ValuePredicate } from 'koota';
import { warmWalks } from '../../warm-walks';

for (const [count, matchesPerTen, writes] of [
  [100, 1, 0],
  [900, 1, 0],
  [900, 9, 0],
  [900, 1, 1],
  [900, 1, 45],
] as const) {
  group(
    `${count} entities, ${matchesPerTen * 10}% initially match, writes per walk: ${writes} @query-where @query-where-small`,
    () => {
      for (const mode of ['Where', 'manual']) {
        bench(mode, function* () {
          warmWalks();
          const world = createWorld();
          const Position = trait({ x: 0 });
          const Health = trait({ current: 100 });
          const isLow: ValuePredicate<typeof Health> = (h) => h.current < 10;
          const units = Array.from({ length: count }, (_, i) =>
            world.spawn(Position, Health({ current: i % 10 < matchesPerTen ? 1 : 100 }))
          );
          // Toggle initially matching entities across the threshold on every walk.
          const changing = units.filter((_, i) => i % 10 < matchesPerTen).slice(0, writes);

          const walk =
            mode === 'Where'
              ? () =>
                  world.query(Position, Where(Health, isLow)).each((p) => {
                    p.x++;
                  })
              : () =>
                  world.query(Position, Health).each((p, h) => {
                    if (h.current < 10) p.x++;
                  });

          let walks = 0;
          yield {
            bench: () => {
              walks++;
              for (const unit of changing) unit.set(Health, { current: walks % 2 === 0 ? 1 : 100 });
              walk();
            },
            snapshot: () => {
              for (let i = 0; i < units.length; i++) {
                let expected = i % 10 < matchesPerTen ? walks : 0;
                if (changing.includes(units[i])) expected = Math.floor(walks / 2);
                assert.equal(units[i].get(Position)!.x, expected);
              }
              return units.length;
            },
          };
          world.destroy();
        });
      }
    }
  );
}

group('threshold crossings with query subscribers @query-where @query-where-hooks', () => {
  for (const [mode, children] of [
    ['direct', 1],
    ['one relation filter', 1],
    ['two relation filters', 1],
    ['one relation filter, 32 children', 32],
  ] as const) {
    bench(mode, function* () {
      const world = createWorld();
      const Health = trait({ current: 100 });
      const Low = Where(Health, (h) => h.current < 25);
      const Parent = relation();
      const parent = world.spawn(Health);
      for (let i = 0; i < children; i++) world.spawn(Parent(parent));
      const filters = [mode === 'direct' ? Low : Parent(Low)];
      if (mode === 'two relation filters') {
        filters.push(Parent(Where(Health, (h) => h.current >= 25)));
      }
      let events = 0;
      for (const filter of filters) {
        world.onEnter([filter], () => events++);
        world.onExit([filter], () => events++);
      }
      let writes = 0;
      yield {
        bench: () => parent.set(Health, { current: ++writes % 2 ? 0 : 100 }),
        snapshot: () => {
          assert.equal(events, writes * filters.length * children);
          return events / writes;
        },
      };
      world.destroy();
    });
  }

  bench('overlapping short and long relation paths', function* () {
    const world = createWorld();
    const Health = trait({ current: 100 });
    const Parent = relation();
    const parent = world.spawn(Health);
    const middle = world.spawn(Parent(parent));
    const child = world.spawn(Parent(parent), Parent(middle));
    const low = Where(Health, (h) => h.current < 25);
    const healthy = Where(Health, (h) => h.current >= 25);
    const either = Or(Parent(healthy), Parent(Parent(low)));
    const view = world.query(either);
    let childEvents = 0;
    const observe = (entity: Entity) => {
      if (entity === child) childEvents++;
    };
    world.onEnter([either], observe);
    world.onExit([either], observe);
    let writes = 0;
    yield {
      bench: () => parent.set(Health, { current: ++writes % 2 ? 0 : 100 }),
      snapshot: () => {
        assert.ok(view.toArray().includes(child));
        assert.equal(childEvents, 0);
        return childEvents;
      },
    };
    world.destroy();
  });
});
