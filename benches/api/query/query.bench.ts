import { assert, bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, Not, relation, trait, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';

const Position = trait({ x: 0, y: 0, z: 0 });
const Velocity = trait({ x: 0, y: 0, z: 0 });
const Health = trait({ hp: 100 });
const IsPlayer = trait();
const IsActive = trait();
const HasPhysics = trait();
const HasRender = trait();
const ChildOf = relation();

/**
 * A query written inline is found again on every call. One matching entity keeps the result
 * small and constant, so these measure the call itself and do not follow the bench size.
 */
group('query call @query @query-api', () => {
  const setup = () => {
    const world = createWorld();
    const grandparent = world.spawn(IsActive);
    const parent = world.spawn(IsPlayer, ChildOf(grandparent));
    const entity = world.spawn(Position, Velocity, Health, ChildOf(parent));
    // A sibling that does not match shows when a call loses its leading trait.
    world.spawn(ChildOf(parent));
    return { world, parent, entity };
  };

  bench('inline, 2 traits', function* () {
    const { world, entity } = setup();
    assert.equal(world.query(Position, Velocity).toArray(), [entity]);
    yield () => world.query(Position, Velocity);
    world.destroy();
  });

  bench('inline, 2 traits + Not', function* () {
    const { world, entity } = setup();
    assert.equal(world.query(Position, Velocity, Not(IsPlayer)).toArray(), [entity]);
    yield () => world.query(Position, Velocity, Not(IsPlayer));
    world.destroy();
  });

  bench('inline, trait + wildcard pair', function* () {
    const { world, entity } = setup();
    assert.equal(world.query(Position, ChildOf('*')).toArray(), [entity]);
    yield () => world.query(Position, ChildOf('*'));
    world.destroy();
  });

  bench('inline, trait + pair with a target', function* () {
    const { world, parent, entity } = setup();
    assert.equal(world.query(Position, ChildOf(parent)).toArray(), [entity]);
    yield () => world.query(Position, ChildOf(parent));
    world.destroy();
  });

  bench('created query, 2 traits', function* () {
    const { world, entity } = setup();
    const query = createQuery(Position, Velocity);
    assert.equal(world.query(query).toArray(), [entity]);
    yield () => world.query(query);
    world.destroy();
  });

  bench('queryFirst inline, 2 traits', function* () {
    const { world, entity } = setup();
    assert.equal(world.queryFirst(Position, Velocity), entity);
    yield () => world.queryFirst(Position, Velocity);
    world.destroy();
  });
});

/**
 * Structural changes while the world holds the queries of twenty systems. Each bench needs the
 * world put back before it runs again. A hook does that around every call and stays out of the
 * timing.
 */
group(`query maintenance ${COUNT} @query @maintenance`, () => {
  const setup = () => {
    const world = createWorld();
    for (const terms of [
      [Position],
      [Velocity],
      [Health],
      [Position, Velocity],
      [Position, Health],
      [Velocity, Health],
      [Position, Velocity, Health],
      [Position, IsActive],
      [Velocity, IsActive],
      [Health, IsActive],
      [HasRender],
      [HasPhysics],
      [HasRender, HasPhysics],
      [Position, HasRender],
      [Position, HasPhysics],
      [Velocity, HasRender],
      [Velocity, HasPhysics],
      [Position, Velocity, HasRender],
      [Position, Velocity, HasPhysics],
      [Position, Velocity, Health, HasRender],
    ]) {
      world.query(...terms);
    }
    return world;
  };

  bench('spawn when 20 queries active', function* () {
    warmTraits();
    const world = setup();

    yield {
      bench: () => {
        for (let i = 0; i < COUNT; i++) world.spawn(Position, Velocity, Health);
      },
      after: () => {
        for (const entity of world.query(Position)) entity.destroy();
        // Commit removals while the world is empty.
        world.query(Position);
      },
      snapshot: () => {
        const spawned = world.query(Position, Velocity, Health).length;
        assert.equal(spawned, COUNT);
        return spawned;
      },
    };

    world.destroy();
  });

  bench('add trait when 20 queries active', function* () {
    warmTraits();
    const world = setup();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position, Velocity));

    yield {
      bench: () => {
        for (let i = 0; i < entities.length; i++) entities[i].add(HasRender);
      },
      after: () => {
        for (const entity of entities) entity.remove(HasRender);
        // Commit removals before the next add.
        world.query(HasRender);
      },
      snapshot: () => {
        const matched = world.query(Position, HasRender).length;
        assert.equal(matched, COUNT);
        return matched;
      },
    };

    world.destroy();
  });

  bench('remove trait and query when 20 queries active', function* () {
    warmTraits();
    const world = setup();
    const entities: Entity[] = Array.from({ length: COUNT }, () =>
      world.spawn(Position, Velocity, Health, HasRender)
    );

    yield {
      bench: () => {
        for (let i = 0; i < entities.length; i++) entities[i].remove(Velocity);
        return world.query(Position, Velocity).length;
      },
      after: () => {
        for (const entity of entities) entity.add(Velocity);
      },
      snapshot: () => {
        const left = world.query(Position, Velocity).length;
        assert.equal(left, 0);
        return left;
      },
    };

    world.destroy();
  });

  bench('shrink a table by half', function* () {
    const world = createWorld();
    const Orbiter = trait();
    const orbiters = world.query(Orbiter);
    yield {
      before: () => {
        for (let i = orbiters.length; i < COUNT; i++) world.spawn(Orbiter, Position, Velocity);
      },
      bench: () => {
        world.defer(() => {
          for (const [table] of orbiters.tables()) table.destroy(COUNT / 2);
        });
      },
      snapshot: () => {
        assert.equal(orbiters.length, COUNT / 2);
        return orbiters.length;
      },
    };
    world.destroy();
  });

  bench('destroyAll on a query in 4 worlds', function* () {
    warmTraits();
    const Expired = trait();
    // Each call gets fresh worlds, each with one entity that is not expired. Four of them keep
    // the call long enough for the clock.
    const build = () => {
      const world = createWorld();
      for (let i = 0; i < COUNT; i++) world.spawn(Expired, Position);
      world.spawn(Position);
      return { world, expired: world.query(Expired), positions: world.query(Position) };
    };
    let scenes: ReturnType<typeof build>[] = [];

    yield {
      before: () => {
        scenes = Array.from({ length: 4 }, build);
      },
      bench: () => {
        for (let i = 0; i < scenes.length; i++) scenes[i].expired.destroyAll();
      },
      after: () => {
        for (const scene of scenes) scene.world.destroy();
      },
      snapshot: () => {
        let remaining = 0;
        for (const scene of scenes) remaining += scene.positions.length;
        assert.equal(remaining, 4);
        return remaining;
      },
    };
  });

  bench('add then remove a trait on a query', function* () {
    warmTraits();
    // Pinned so the removals never move the trait out of the tables.
    const IsSelected = trait({ at: 0 }).setStorage('table');
    const world = setup();
    for (let i = 0; i < COUNT; i++) world.spawn(Position, Velocity, Health, HasRender);
    const bodies = world.query(Position, Velocity);

    yield {
      bench: () => {
        bodies.add(IsSelected);
        bodies.remove(IsSelected);
        return bodies.length;
      },
      snapshot: () => {
        assert.equal(world.query(IsSelected).length, 0);
        return bodies.length;
      },
    };

    world.destroy();
  });
});
