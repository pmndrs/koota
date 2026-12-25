import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Index, relation, Self, trait, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

const Position = trait({ x: 0, y: 0, z: 0 });

group(`relation mutations ${COUNT} @relation @mutation`, () => {
  bench('relation add + remove', function* () {
    warmTraits();
    const Link = relation();
    const world = createWorld();
    const pair = Link(world.spawn());
    const sources = Array.from({ length: COUNT }, () => world.spawn());

    yield {
      step: () => {
        for (let i = 0; i < sources.length; i++) {
          sources[i].add(pair);
          sources[i].remove(pair);
        }
      },
      snapshot: () => {
        assert.equal(sources[COUNT - 1].has(pair), false);
        assert.equal(world.query(Link('*')).length, 0);
        return sources.length;
      },
    };

    world.destroy();
  });

  bench('relation set', function* () {
    const Link = relation({ store: { weight: 0 } });
    const world = createWorld();
    const pair = Link(world.spawn());
    const sources = Array.from({ length: COUNT }, () => world.spawn(pair));
    let frame = 0;

    yield {
      step: () => {
        frame ^= 1;
        for (let i = 0; i < sources.length; i++) sources[i].set(pair, { weight: frame });
      },
      snapshot: () => {
        assert.equal(sources[COUNT - 1].get(pair), { weight: frame });
        return sources.length;
      },
    };

    world.destroy();
  });
});

group(`children of one parent ${COUNT} @relation @lifecycle`, () => {
  bench('spawn + destroy children', function* () {
    warmTraits();
    const world = createWorld();
    const ChildOf = relation();
    const parent = world.spawn();
    const children: Entity[] = [];

    yield {
      step: () => {
        for (let i = 0; i < COUNT; i++) children[i] = world.spawn(ChildOf(parent));
        for (let i = 0; i < COUNT; i++) children[i].destroy();
      },
      snapshot: () => {
        assert.equal(world.query(ChildOf(parent)).length, 0);
        return children.length;
      },
    };

    world.destroy();
  });

  bench('spawn children + destroy the parent', function* () {
    warmTraits();
    const world = createWorld();
    const ChildOf = relation({ autoDestroy: 'orphan' });

    yield {
      step: () => {
        const parent = world.spawn();
        for (let i = 0; i < COUNT; i++) world.spawn(ChildOf(parent));
        parent.destroy();
      },
      snapshot: () => {
        const count = world.query(ChildOf('*')).length;
        assert.equal(count, 0);
        return count;
      },
    };

    world.destroy();
  });
});

group(`relation reads ${COUNT} @relation @accessor`, () => {
  // Half of the entities hold the pair.
  for (const wildcard of [false, true]) {
    bench(wildcard ? 'has a wildcard pair' : 'has a pair with a target', function* () {
      const Link = relation({ exclusive: !wildcard });
      const world = createWorld();
      const concrete = Link(world.spawn());
      const pair = wildcard ? Link('*') : concrete;
      const entities = Array.from({ length: COUNT }, (_, i) =>
        i % 2 ? world.spawn() : world.spawn(concrete)
      );

      const count = yield () => {
        let count = 0;
        for (let i = 0; i < entities.length; i++) {
          if (entities[i].has(pair)) count++;
        }
        return count;
      };

      assert.equal(count, COUNT / 2);
      world.destroy();
    });
  }

  bench('targetFor', function* () {
    const world = createWorld();
    const Parent = relation({ exclusive: true });
    const parents = Array.from({ length: COUNT / 16 }, () => world.spawn());
    const children = Array.from({ length: COUNT }, (_, i) =>
      world.spawn(Parent(parents[i % parents.length]))
    );

    const result = yield () => {
      let sum = 0;
      for (const child of children) sum += child.targetFor(Parent)!;
      return sum;
    };

    assert.equal(result, parents.reduce((sum, parent) => sum + parent, 0) * 16);
    world.destroy();
  });
});

group(`relation walks ${COUNT} @relation @query`, () => {
  bench('each over the children of one parent', function* () {
    warmWalks();
    const world = createWorld();
    const Parent = relation({ exclusive: true });
    const parent = world.spawn();
    let expected = 0;
    for (let i = 0; i < COUNT; i++) expected += world.spawn(Parent(parent));
    // The walk records each entity by its place in the walk. A counter or total kept in a
    // variable outside the callback would cost more than the walk and hide it.
    const seen: number[] = Array.from({ length: COUNT }, () => 0);

    yield {
      step: () => {
        world.query(Parent(parent), Self, Index).each((entity, i) => {
          seen[i] = entity;
        });
      },
      snapshot: () => {
        const sum = seen.reduce((sum, entity) => sum + entity, 0);
        assert.equal(sum, expected);
        return sum;
      },
    };
    world.destroy();
  });

  bench('each with the target of every entity', function* () {
    warmWalks();
    const world = createWorld();
    const Parent = relation({ exclusive: true });
    // The walk sums into this trait, as a system would. It starts at a fraction so its column
    // holds floats from the first write.
    const Total = trait({ value: 0.5 });
    const parent = world.spawn();
    const children = Array.from({ length: COUNT }, () => world.spawn(Total, Parent(parent)));
    let frames = 0;

    yield {
      step: () => {
        frames++;
        world.query(Total, Parent('*')).each((total, target) => {
          total.value += target;
        });
      },
      snapshot: () => {
        assert.equal(children[COUNT - 1].get(Total), { value: 0.5 + parent * frames });
        return COUNT;
      },
    };
    world.destroy();
  });

  bench('query the children of a new parent', function* () {
    warmTraits();
    const world = createWorld();
    const ChildOf = relation();
    const parent = world.spawn(Position);
    for (let i = 0; i < COUNT; i++) world.spawn(Position, ChildOf(parent));

    const result = yield () => {
      const target = world.spawn(Position);
      const child = world.spawn(Position, ChildOf(target));
      const length = world.query(Position, ChildOf(target)).length;
      target.destroy();
      child.destroy();
      return length;
    };

    assert.equal(result, 1);
    assert.equal(world.entities.length, COUNT + 2);
    world.destroy();
    return { snapshot: result };
  });
});

/** Changes one child while every other parent holds a query of its own eight children. */
group(`upkeep among queried parents ${COUNT} @relation @query @upkeep`, () => {
  const ChildOf = relation();
  const setup = () => {
    const world = createWorld();
    for (let p = 0; p < COUNT / 8; p++) {
      const parent = world.spawn();
      for (let c = 0; c < 8; c++) world.spawn(Position, ChildOf(parent));
      world.query(Position, ChildOf(parent));
    }
    const parent = world.spawn();
    const other = world.spawn();
    const child = world.spawn(Position, ChildOf(parent));
    return { world, parent, other, child };
  };

  bench('move a child between two parents x100', function* () {
    warmTraits();
    const { world, parent, other, child } = setup();
    const from = ChildOf(parent);
    const to = ChildOf(other);
    yield () => {
      for (let i = 0; i < 50; i++) {
        child.remove(from);
        child.add(to);
        child.remove(to);
        child.add(from);
      }
    };
    world.destroy();
  });

  bench('spawn + destroy a child x100', function* () {
    warmTraits();
    const { world, parent } = setup();
    const pair = ChildOf(parent);
    yield () => {
      for (let i = 0; i < 100; i++) world.spawn(Position, pair).destroy();
    };
    world.destroy();
  });
});
