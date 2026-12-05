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
 * world put back before it runs again, so it times its own work. A short bench is otherwise run
 * several times between resets, and every run after the first would find nothing left to do.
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

    let spawned = 0;

    const run = () => {
      const start = performance.now();
      for (let i = 0; i < COUNT; i++) world.spawn(Position, Velocity, Health);
      const elapsed = performance.now() - start;
      spawned = world.query(Position, Velocity, Health).length;
      for (const entity of world.query(Position)) entity.destroy();
      // Commit removals while the world is empty.
      world.query(Position);
      return elapsed * 1e6;
    };

    yield {
      heap: false,
      manual: run,
      snapshot: () => {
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

    let matched = 0;

    const run = () => {
      const start = performance.now();
      for (let i = 0; i < entities.length; i++) entities[i].add(HasRender);
      const elapsed = performance.now() - start;
      matched = world.query(Position, HasRender).length;
      for (const entity of entities) entity.remove(HasRender);
      // Commit removals before the next add.
      world.query(HasRender);
      return elapsed * 1e6;
    };

    yield {
      heap: false,
      manual: run,
      snapshot: () => {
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

    let left = 0;

    const run = () => {
      const start = performance.now();
      for (let i = 0; i < entities.length; i++) entities[i].remove(Velocity);
      left = world.query(Position, Velocity).length;
      const elapsed = performance.now() - start;
      for (const entity of entities) entity.add(Velocity);
      return elapsed * 1e6;
    };

    yield {
      heap: false,
      manual: run,
      snapshot: () => {
        assert.equal(left, 0);
        return left;
      },
    };

    world.destroy();
  });

  bench('destroyAll on a query', function* () {
    warmTraits();
    const Expired = trait();
    let remaining = 0;

    yield {
      heap: false,
      manual: () => {
        const world = createWorld();
        for (let i = 0; i < COUNT; i++) world.spawn(Expired, Position);
        world.spawn(Position);
        const expired = world.query(Expired);
        const positions = world.query(Position);
        const start = performance.now();
        expired.destroyAll();
        const elapsed = performance.now() - start;
        remaining = positions.length;
        world.destroy();
        return elapsed * 1e6;
      },
      snapshot: () => {
        assert.equal(remaining, 1);
        return remaining;
      },
    };
  });
});
