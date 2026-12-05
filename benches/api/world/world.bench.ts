import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, relation, trait, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';

const Position = trait({ x: 0, y: 0, z: 0 });
const Velocity = trait({ x: 0, y: 0, z: 0 });
const Mass = trait({ value: 1 });

/** The entity benches run again through the world, which is how an isolated world is used. */
group(`world-first ${COUNT} @world-first`, () => {
  bench('world.has', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));

    const result = yield () => {
      let matches = 0;
      for (let i = 0; i < entities.length; i++) {
        if (world.has(entities[i], Position)) matches++;
      }
      return matches;
    };

    world.destroy();
    return result;
  });

  bench('world.set', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));

    yield {
      bench: () => {
        for (let i = 0; i < entities.length; i++) {
          world.set(entities[i], Position, { x: i, y: i, z: i });
        }
      },
      snapshot: () => world.get(entities[COUNT - 1], Position),
    };

    world.destroy();
  });

  bench('world.add + remove, 1 query', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    world.query(Tag);

    yield {
      bench: () => {
        for (let i = 0; i < entities.length; i++) {
          world.add(entities[i], Tag);
          world.remove(entities[i], Tag);
        }
      },
      snapshot: () => {
        assert.equal(world.query(Tag).length, 0);
        return entities.length;
      },
    };

    world.destroy();
  });

  bench('world.spawn + destroy, 3 traits', function* () {
    warmTraits();
    const world = createWorld();
    const entities: Entity[] = [];

    yield {
      bench: () => {
        for (let i = 0; i < COUNT; i++) entities.push(world.spawn(Position, Velocity, Mass));
        for (let i = 0; i < entities.length; i++) world.destroy(entities[i]);
        entities.length = 0;
      },
      snapshot: () => world.query(Position).length,
    };

    world.destroy();
  });
});

/** A world is created and destroyed whole, so these do not follow the bench size. */
group('world lifecycle @world', () => {
  bench('create 10 worlds with 43 entities and 30 rare traits each', function* () {
    warmTraits();
    const traits = Array.from({ length: 30 }, () =>
      trait({ a: [0, 0, 0], b: [0, 0, 0], c: [0, 0, 0], x: 0, y: 0, z: 0, w: 0 })
    );
    const tags = Array.from({ length: 30 }, () => trait());
    const Pose = trait({ p: [0, 0, 0], q: [0, 0, 0, 1], scale: 1 });
    let posed = 0;

    // The worlds are destroyed before the next run, so the bench times its own work.
    const run = () => {
      const start = performance.now();
      const worlds = Array.from({ length: 10 }, () => {
        const world = createWorld();
        const entities = Array.from({ length: 43 }, () => world.spawn(Pose));
        world.add(...tags);
        for (let i = 0; i < traits.length; i++) {
          entities[Math.floor((i * entities.length) / traits.length)].add(traits[i]);
        }
        return world;
      });
      const elapsed = performance.now() - start;
      posed = 0;
      for (const world of worlds) {
        posed += world.query(Pose).length;
        world.destroy();
      }
      return elapsed * 1e6;
    };

    yield {
      heap: false,
      manual: run,
      snapshot: () => {
        assert.equal(posed, 430);
        return posed;
      },
    };
  });

  bench('destroy a world of 32 entities', function* () {
    warmTraits();
    const Visible = trait();
    const ChildOf = relation({ exclusive: true, autoDestroy: 'source' });
    let remaining = 0;

    yield {
      heap: false,
      manual: () => {
        const world = createWorld();
        const parent = world.spawn(Position, Visible);
        const child = ChildOf(parent);
        for (let i = 1; i < 32; i++) world.spawn(Position, Visible, child);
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
});
