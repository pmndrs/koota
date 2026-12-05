import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, ordered, R, relation, trait, type SortKeySelector } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

group(`sortBy ${COUNT} @sort-by`, () => {
  // A walk in key order, with the order still good or made stale by one write.
  for (const refresh of [false, true]) {
    bench(refresh ? 'each after a key write' : 'each over a kept order', function* () {
      warmWalks();
      const world = createWorld();
      const Revision = trait({ current: 0 });
      const Tile = trait({ z: 18, x: 0, y: 0, width: 1, height: 1 });
      // The walk sums into this trait, as a system would. It starts at a fraction so its
      // column holds floats from the first write.
      const Total = trait({ value: 0.5 });
      for (let i = 0; i < COUNT; i++) world.spawn(Revision, Tile, Total);
      const query = world.query(R(Tile), Total);
      const first = query.first!;
      const view = query.sortBy(Revision, (revision) => revision.current);
      let frames = 1;
      const visit = (tile: { readonly z: number }, total: { value: number }) => {
        total.value += tile.z;
      };
      view.each(visit);

      yield {
        bench: () => {
          // One same-value write invalidates all keys without measuring a full write pass.
          if (refresh) first.set(Revision, { current: 1 });
          frames++;
          view.each(visit);
        },
        snapshot: () => {
          assert.equal(first.get(Total), { value: 0.5 + 18 * frames });
          return COUNT;
        },
      };
      world.destroy();
    });
  }

  // The order read again after one entity is replaced or one key is written.
  for (const workload of ['churn', 'single write'] as const) {
    bench(`entities after ${workload}`, function* () {
      warmWalks();
      warmTraits();
      const world = createWorld();
      const Value = trait({ key: 0, x: 0, y: 0, z: 0 });
      let serial = 0;
      const spawn = () => world.spawn(Value({ key: ((serial++ * 7919) % 100_000) / 10 }));
      for (let i = 0; i < COUNT; i++) spawn();
      const query = world.query(Value);
      const selector: SortKeySelector<typeof Value> = (value) => value.key;
      const first = query.first!;
      let result = query.sortBy(Value, selector).entities;

      yield {
        bench: () => {
          if (workload === 'churn') {
            world.query(Value).first!.destroy();
            spawn();
          } else {
            first.set(Value, { key: ((serial++ * 7919) % 100_000) / 10 });
          }
          result = query.sortBy(Value, selector).entities;
        },
        snapshot: () => {
          assert.equal(result.length, COUNT);
          let previous = -Infinity;
          for (const entity of result) {
            const key = selector(entity.get(Value)!);
            assert.equal(key >= previous, true);
            previous = key;
          }
          return result.length;
        },
      };
      world.destroy();
    });
  }
});

group(`ordered children ${COUNT} @ordered-view @relation`, () => {
  bench('each over the children of one parent', function* () {
    warmWalks();
    const world = createWorld();
    const Position = trait({ x: 0 });
    // The walk sums into this trait, as a system would. It starts at a fraction so its column
    // holds floats from the first write.
    const Total = trait({ value: 0.5 });
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn(Children);
    let last = parent;
    for (let i = 0; i < COUNT; i++) last = world.spawn(Position({ x: i }), Total, ChildOf(parent));
    const children = parent.get(Children)!.select(R(Position), Total);
    assert.equal(children.length, COUNT);
    let frames = 0;

    yield {
      bench: () => {
        frames++;
        children.each((position, total) => {
          total.value += position.x;
        });
      },
      snapshot: () => {
        assert.equal(last.get(Total), { value: 0.5 + (COUNT - 1) * frames });
        return COUNT;
      },
    };
    world.destroy();
  });
});
