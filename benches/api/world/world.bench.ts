import { assert, bench, group } from '@pmndrs/labs';
import { createAdded, createWorld, relation, trait, type Entity, type World } from 'koota';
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

  bench('spawn, read Added and destroy, 3 traits', function* () {
    warmTraits();
    const world = createWorld();
    const Added = createAdded();
    const entities: Entity[] = [];
    world.query(Added(Position, Velocity, Mass));

    const result = yield () => {
      for (let i = 0; i < COUNT; i++) entities[i] = world.spawn(Position, Velocity, Mass);
      const count = world.query(Added(Position, Velocity, Mass)).length;
      for (let i = 0; i < COUNT; i++) world.destroy(entities[i]);
      return count;
    };

    world.destroy();
    assert.equal(result, COUNT);
    return result;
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
    let worlds: World[] = [];

    yield {
      bench: () => {
        worlds = Array.from({ length: 10 }, () => {
          const world = createWorld();
          const entities = Array.from({ length: 43 }, () => world.spawn(Pose));
          world.add(...tags);
          for (let i = 0; i < traits.length; i++) {
            entities[Math.floor((i * entities.length) / traits.length)].add(traits[i]);
          }
          return world;
        });
      },
      // The worlds are destroyed outside the timing.
      after: () => {
        for (const world of worlds) world.destroy();
      },
      snapshot: () => {
        let posed = 0;
        for (const world of worlds) posed += world.query(Pose).length;
        assert.equal(posed, 430);
        return posed;
      },
    };
  });

  bench('destroy 10 worlds of 32 entities', function* () {
    warmTraits();
    const Visible = trait();
    const ChildOf = relation({ exclusive: true, autoDestroy: 'source' });
    const build = () => {
      const world = createWorld();
      const parent = world.spawn(Position, Visible);
      const child = ChildOf(parent);
      for (let i = 1; i < 32; i++) world.spawn(Position, Visible, child);
      world.query(ChildOf('*'));
      return { world, visible: world.query(Position, Visible) };
    };
    let scenes: ReturnType<typeof build>[] = [];

    yield {
      before: () => {
        scenes = Array.from({ length: 10 }, build);
      },
      bench: () => {
        for (let i = 0; i < scenes.length; i++) scenes[i].world.destroy();
      },
      snapshot: () => {
        let remaining = 0;
        for (const scene of scenes) remaining += scene.visible.length;
        assert.equal(remaining, 0);
        return remaining;
      },
    };
  });
});
