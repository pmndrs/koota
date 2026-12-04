import { assert, bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, trait, type Entity } from 'koota';
import { warmArchetypes } from '../../warm-archetypes';

const Position = trait({ x: 0, y: 0, z: 0 });
const Velocity = trait({ x: 0, y: 0, z: 0 });

group('entity mutations 10k @entity @mutation', () => {
  for (const queryCount of [0, 1]) {
    bench(`entity.add + remove, ${queryCount} queries`, function* () {
      warmArchetypes();
      const Tag = trait();
      const world = createWorld();
      const entities = Array.from({ length: 10_000 }, () => world.spawn());
      const queries = Array.from({ length: queryCount }, (_, i) =>
        createQuery(Tag, ...(i % 2 ? [Position] : []))
      );
      for (const query of queries) world.query(query);

      yield {
        bench: () => {
          for (let i = 0; i < entities.length; i++) {
            entities[i].add(Tag);
            entities[i].remove(Tag);
          }
        },
        snapshot: () => {
          assert.equal(entities[9999].has(Tag), false);
          for (const query of queries) assert.equal(world.query(query).length, 0);
          return entities.length;
        },
      };

      world.destroy();
    });
  }

  bench('entity.add 3 traits with trait and query subscribers', function* () {
    warmArchetypes();
    const Active = trait();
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

  bench('entity.add + remove 4 traits, 1 query', function* () {
    warmArchetypes();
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
    warmArchetypes();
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
      snapshot: () => world.entities.length,
      after: () => world.reset(),
    };

    world.destroy();
  });

  bench('spawn with 1 trait', function* () {
    warmArchetypes();
    const world = createWorld();

    yield {
      bench: () => {
        for (let i = 0; i < 10_000; i++) {
          world.spawn(Position);
        }
      },
      snapshot: () => world.query(Position).length,
      after: () => world.reset(),
    };

    world.destroy();
  });

  bench('spawn with 8 traits', function* () {
    warmArchetypes();
    const world = createWorld();
    const traits = Array.from({ length: 8 }, () => trait({ value: 0 }));

    yield {
      bench: () => {
        for (let i = 0; i < 10_000; i++) world.spawn(...traits);
      },
    };

    world.destroy();
  });
});

group('spawn 10k into rows that are already there @entity @lifecycle @spawn', () => {
  bench('spawn with no traits', function* () {
    warmArchetypes();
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
    warmArchetypes();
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
    warmArchetypes();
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

  bench('entity.has with two required traits', function* () {
    const world = createWorld();
    const entities: Entity[] = [];
    for (let i = 0; i < 2_500; i++) {
      entities.push(
        world.spawn(),
        world.spawn(Position),
        world.spawn(Velocity),
        world.spawn(Position, Velocity)
      );
    }

    const matches = yield () => {
      let count = 0;
      for (const entity of entities) {
        if (entity.has(Position) && entity.has(Velocity)) count++;
      }
      return count;
    };

    assert.equal(matches, 2_500);
    world.destroy();
  });
});

group('entity.destroy 10k @entity @lifecycle', () => {
  bench('destroy entities', function* () {
    warmArchetypes();
    const world = createWorld();
    const entities: Entity[] = [];
    const spawn = () => {
      for (let i = 0; i < 10_000; i++) entities[i] = world.spawn(Position);
    };
    spawn();

    yield {
      bench: () => {
        for (let i = 0; i < entities.length; i++) {
          entities[i].destroy();
        }
      },
      snapshot: () => entities.filter((entity) => world.has(entity)).length,
      after: spawn,
    };

    world.destroy();
  });

  bench('destroy entities with 3 traits', function* () {
    warmArchetypes();
    const world = createWorld();
    const Tag = trait();
    const entities: Entity[] = [];
    const spawn = () => {
      for (let i = 0; i < 10_000; i++) entities[i] = world.spawn(Position, Velocity, Tag);
    };
    spawn();

    yield {
      bench: () => {
        for (let i = 0; i < entities.length; i++) {
          entities[i].destroy();
        }
      },
      snapshot: () => entities.filter((entity) => world.has(entity)).length,
      after: spawn,
    };

    world.destroy();
  });
});

group('entity get set 10k @entity @accessor @set', () => {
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
    const out = Position.record();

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
