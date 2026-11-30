import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, record, trait, type Entity } from 'koota';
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
      bench: () => {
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
      bench: () => {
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

  bench('destroy entities with 3 traits', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    const entities: Entity[] = [];

    yield {
      before: () => {
        for (let i = 0; i < COUNT; i++) entities[i] = world.spawn(Position, Velocity, Tag);
      },
      bench: () => {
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
});

group(`entity mutations ${COUNT} @entity @mutation`, () => {
  bench('add + remove a tag, 1 query', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    world.query(Tag);

    yield {
      bench: () => {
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
      bench: () => {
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

/**
 * Spawn is measured twice. A world that starts empty has to make room as it fills, which it pays
 * once for every row. A world that has reached its size spawns into rows that are already there,
 * which is what a running app pays.
 */
group('spawn 10k into an empty world @entity @lifecycle @spawn', () => {
  bench('spawn with no traits', function* () {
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
      bench: () => {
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

group('spawn 10k into rows that are already there @entity @lifecycle @spawn', () => {
  bench('spawn with no traits', function* () {
    const world = createWorld();
    const entities: Entity[] = Array.from({ length: 10_000 });
    const fill = () => {
      for (let i = 0; i < 10_000; i++) entities[i] = world.spawn();
    };
    const empty = () => {
      for (let i = 0; i < 10_000; i++) entities[i].destroy();
    };
    // One round first, so every row the bench spawns into is already there.
    fill();
    const count = world.entities.length;
    empty();

    yield { bench: fill, snapshot: () => world.entities.length - count, after: empty };

    world.destroy();
  });

  bench('spawn with 1 trait', function* () {
    const world = createWorld();
    const entities: Entity[] = Array.from({ length: 10_000 });
    const fill = () => {
      for (let i = 0; i < 10_000; i++) entities[i] = world.spawn(Position);
    };
    const empty = () => {
      for (let i = 0; i < 10_000; i++) entities[i].destroy();
    };
    fill();
    empty();

    yield { bench: fill, snapshot: () => world.query(Position).length, after: empty };

    world.destroy();
  });

  bench('spawn with 8 traits', function* () {
    const world = createWorld();
    const traits = Array.from({ length: 8 }, () => trait({ value: 0 }));
    const entities: Entity[] = Array.from({ length: 10_000 });
    const fill = () => {
      for (let i = 0; i < 10_000; i++) entities[i] = world.spawn(...traits);
    };
    const empty = () => {
      for (let i = 0; i < 10_000; i++) entities[i].destroy();
    };
    fill();
    empty();

    yield { bench: fill, snapshot: () => world.query(...traits).length, after: empty };

    world.destroy();
  });
});

group('entity.has dispatch 10k @entity @has', () => {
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
    return result;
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
    return result;
  });

  bench('entity.get out', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, i) => world.spawn(Position({ x: i })));
    const out = record(Position);

    const result = yield () => {
      let sum = 0;
      for (let i = 0; i < entities.length; i++) sum += entities[i].get(Position, out)!.x;
      return sum;
    };

    world.destroy();
    return result;
  }).batch(true);

  // A set with a value, with a callback, and with a subscriber told of each change.
  for (const mode of ['value', 'callback', 'subscribed'] as const) {
    bench(mode === 'value' ? 'entity.set' : `entity.set ${mode}`, function* () {
      const world = createWorld();
      const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
      let frame = 0;
      let notifications = 0;
      if (mode === 'subscribed') world.onChange(Position, () => notifications++);

      yield {
        bench: () => {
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
