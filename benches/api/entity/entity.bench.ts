import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, identifier, machine, record, relation, trait, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';

const Position = trait({ x: 0, y: 0, z: 0 });
const Velocity = trait({ x: 0, y: 0, z: 0 });

/**
 * Each of these needs the world put back before it runs again. A hook does that around every
 * call and stays out of the timing. The world itself is kept, so a spawn lands in a world that
 * already knows its traits, as it does in an app after its first frame.
 */
group(`entity lifecycle ${COUNT} @entity @lifecycle`, () => {
  bench('spawn with 1 trait', function* () {
    warmTraits();
    const world = createWorld();
    const entities: Entity[] = [];

    yield {
      step: () => {
        for (let i = 0; i < COUNT; i++) entities[i] = world.spawn(Position);
      },
      after: () => {
        for (let i = 0; i < COUNT; i++) entities[i].destroy();
      },
      // Counted without a query, which the spawns would then have to keep up to date.
      snapshot: () => {
        let spawned = 0;
        for (let i = 0; i < COUNT; i++) if (entities[i].has(Position)) spawned++;
        assert.equal(spawned, COUNT);
        return spawned;
      },
    };

    world.destroy();
  });

  bench('spawn with 3 traits', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    const entities: Entity[] = [];

    yield {
      step: () => {
        for (let i = 0; i < COUNT; i++) entities[i] = world.spawn(Position, Velocity, Tag);
      },
      after: () => {
        for (let i = 0; i < COUNT; i++) entities[i].destroy();
      },
      snapshot: () => {
        let spawned = 0;
        for (let i = 0; i < COUNT; i++) {
          if (entities[i].has(Position) && entities[i].has(Velocity) && entities[i].has(Tag))
            spawned++;
        }
        assert.equal(spawned, COUNT);
        return spawned;
      },
    };

    world.destroy();
  });

  // Parts of a scene, sixteen to a parent, with and without a name of their own.
  for (const named of [false, true]) {
    bench(named ? 'spawn a named child' : 'spawn a child', function* () {
      warmTraits();
      const ChildOf = relation({ exclusive: true });
      const Name = identifier({ scope: ChildOf });
      const world = createWorld();
      const parents = Array.from({ length: COUNT / 16 }, () => world.spawn());
      const keys = Array.from({ length: 16 }, (_, i) => `part-${i}`);
      const entities: Entity[] = [];

      yield {
        step: () => {
          for (let i = 0; i < COUNT; i++) {
            const parent = ChildOf(parents[i >> 4]);
            entities[i] = named
              ? world.spawn(Position, Velocity, parent, Name(keys[i & 15]))
              : world.spawn(Position, Velocity, parent);
          }
        },
        after: () => {
          for (let i = 0; i < COUNT; i++) entities[i].destroy();
        },
        snapshot: () => {
          let spawned = 0;
          for (let i = 0; i < COUNT; i++) {
            const parent = parents[i >> 4];
            if (entities[i].targetFor(ChildOf) !== parent) continue;
            if (!named || world.lookup(parent, Name(keys[i & 15])) === entities[i]) spawned++;
          }
          assert.equal(spawned, COUNT);
          return spawned;
        },
      };

      world.destroy();
    });
  }

  bench('destroy entities with 3 traits', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    const entities: Entity[] = [];

    yield {
      before: () => {
        for (let i = 0; i < COUNT; i++) entities[i] = world.spawn(Position, Velocity, Tag);
      },
      step: () => {
        for (let i = 0; i < COUNT; i++) entities[i].destroy();
      },
      snapshot: () => {
        const alive = world.query(Position).length;
        assert.equal(alive, 0);
        return alive;
      },
    };

    world.destroy();
  });

  // A state, a parent and a key each leave something to release when nobody follows the entity.
  for (const how of ['one by one', 'as a view']) {
    bench(`destroy named children with a state ${how}`, function* () {
      warmTraits();
      const Idle = trait();
      const Mood = machine({ states: { Idle }, initial: Idle });
      const ChildOf = relation({ exclusive: true });
      const Name = identifier<number>();
      const world = createWorld();
      const parent = world.spawn();
      const entities: Entity[] = [];

      yield {
        before: () => {
          for (let i = 0; i < COUNT; i++) {
            entities[i] = world.spawn(Position, Mood, ChildOf(parent), Name(i));
          }
        },
        step: () => {
          if (how === 'as a view') world.query(Position).destroy('all');
          else for (let i = 0; i < COUNT; i++) entities[i].destroy();
        },
        snapshot: () => {
          const alive = world.query(Position).length;
          assert.equal(alive, 0);
          return alive;
        },
      };

      world.destroy();
    });
  }
});

group(`entity mutations ${COUNT} @entity @mutation`, () => {
  bench('add + remove a tag, 1 query', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    world.query(Tag);

    yield {
      step: () => {
        for (let i = 0; i < entities.length; i++) {
          entities[i].add(Tag);
          entities[i].remove(Tag);
        }
      },
      snapshot: () => {
        assert.equal(entities[COUNT - 1].has(Tag), false);
        assert.equal(world.query(Tag).length, 0);
        return entities.length;
      },
    };

    world.destroy();
  });

  bench('add + remove 4 traits, 1 query', function* () {
    warmTraits();
    const traits = Array.from({ length: 4 }, () => trait({ value: 0 }));
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    world.query(...traits);

    yield {
      step: () => {
        for (let i = 0; i < entities.length; i++) {
          entities[i].add(...traits);
          entities[i].remove(...traits);
        }
      },
      snapshot: () => {
        assert.equal(world.query(...traits).length, 0);
        return entities.length;
      },
    };

    world.destroy();
  });

  for (const storage of ['table', 'sparse'] as const) {
    for (const hooked of [false, true]) {
      const hooks = hooked ? 'hooks on its other traits' : 'no hooks';
      bench(`add + remove 3 ${storage} traits, ${hooks}`, function* () {
        warmTraits();
        const Burning = trait({ damage: 1, left: 8 }).setStorage(storage);
        const Slowed = trait({ factor: 0.5 }).setStorage(storage);
        const Stunned = trait().setStorage(storage);
        const world = createWorld();
        const entities = Array.from({ length: COUNT }, () => world.spawn(Position, Velocity));
        let events = 0;
        if (hooked) for (const Data of [Position, Velocity]) world.onAdd(Data, () => events++);

        yield {
          step: () => {
            for (let i = 0; i < entities.length; i++) {
              entities[i].add(Burning({ damage: 2, left: 4 }), Slowed, Stunned);
              entities[i].remove(Burning, Slowed, Stunned);
            }
          },
          snapshot: () => {
            assert.equal(events, 0);
            assert.equal(world.query(Burning).length, 0);
            return entities.length;
          },
        };

        world.destroy();
      });
    }
  }

  bench('add 3 traits with trait and query subscribers', function* () {
    warmTraits();
    const Active = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    let events = 0;
    const count = () => events++;
    world.onAdd(Position, count);
    world.onChange(Velocity, count);
    world.onEnter([Position, Velocity], count);
    world.onEnter([Position, Velocity, Active], count);

    yield {
      step: () => {
        for (const entity of entities) entity.add(Position, Velocity, Active);
      },
      // The traits come off again outside the timing.
      after: () => {
        for (const entity of entities) entity.remove(Position, Velocity, Active);
        events = 0;
      },
      snapshot: () => {
        assert.equal(events, entities.length * 4);
        return events;
      },
    };

    world.destroy();
  });
});

group(`entity accessors ${COUNT} @entity @accessor`, () => {
  bench('entity.has', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));

    const result = yield () => {
      let matches = 0;
      for (let i = 0; i < entities.length; i++) {
        if (entities[i].has(Position)) matches++;
      }
      return matches;
    };

    world.destroy();
    return { snapshot: result };
  });

  bench('entity.get', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, i) => world.spawn(Position({ x: i })));

    const result = yield () => {
      let sum = 0;
      for (let i = 0; i < entities.length; i++) sum += entities[i].get(Position)!.x;
      return sum;
    };

    world.destroy();
    return { snapshot: result };
  });

  bench('entity.get out', { batch: true }, function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, i) => world.spawn(Position({ x: i })));
    const out = record(Position);

    const result = yield () => {
      let sum = 0;
      for (let i = 0; i < entities.length; i++) sum += entities[i].get(Position, out)!.x;
      return sum;
    };

    world.destroy();
    return { snapshot: result };
  });

  // A set with a value, with a callback, and with a subscriber told of each change.
  for (const mode of ['value', 'callback', 'subscribed'] as const) {
    bench(mode === 'value' ? 'entity.set' : `entity.set ${mode}`, function* () {
      const world = createWorld();
      const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
      let frame = 0;
      let notifications = 0;
      if (mode === 'subscribed') world.onChange(Position, () => notifications++);

      yield {
        step: () => {
          frame++;
          notifications = 0;
          for (let i = 0; i < entities.length; i++) {
            if (mode === 'callback') {
              entities[i].set(Position, (position) => ({
                x: position.x + 1,
                y: position.y + 1,
                z: position.z + 1,
              }));
            } else {
              entities[i].set(Position, { x: frame, y: frame, z: frame });
            }
          }
        },
        snapshot: () => {
          assert.equal(entities[COUNT - 1].get(Position), { x: frame, y: frame, z: frame });
          if (mode === 'subscribed') assert.equal(notifications, entities.length);
          return entities.length;
        },
      };

      world.destroy();
    });
  }
});
