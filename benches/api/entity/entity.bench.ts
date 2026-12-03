import { assert, bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, trait, type Entity } from 'koota';
import { warmTraits } from '../../warm-traits';

const Position = trait({ x: 0, y: 0, z: 0 });
const Velocity = trait({ x: 0, y: 0, z: 0 });

group('entity mutations 10k @entity @mutation', () => {
  for (const queryCount of [0, 1]) {
    bench(`entity.add + remove, ${queryCount} queries`, function* () {
      warmTraits();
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

  for (const configured of [false, true]) {
    bench(`entity.add 3 traits, ${configured ? 'configured' : 'bare'}, no observers`, function* () {
      warmTraits();
      const Active = trait();
      const world = createWorld();
      const entities = Array.from({ length: 10_000 }, () => world.spawn());

      yield {
        bench: configured
          ? () => {
              for (const entity of entities) entity.add(Position({ x: 1 }), Velocity, Active);
            }
          : () => {
              for (const entity of entities) entity.add(Position, Velocity, Active);
            },
        snapshot: () => {
          const last = entities[entities.length - 1];
          assert.equal(last.get(Position)!.x, configured ? 1 : 0);
          assert.equal(last.has(Velocity) && last.has(Active), true);
          return entities.length;
        },
        after: () => {
          for (const entity of entities) entity.remove(Position, Velocity, Active);
        },
      };

      world.destroy();
    });
  }

  bench('entity.add 3 traits with trait and query subscribers', function* () {
    warmTraits();
    const Active = trait();
    const world = createWorld();
    const entities = Array.from({ length: 10_000 }, () => world.spawn());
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
      snapshot: () => {
        assert.equal(events, entities.length * 4);
        return events;
      },
      after: () => {
        for (const entity of entities) entity.remove(Position, Velocity, Active);
        events = 0;
      },
    };

    world.destroy();
  });

  bench('entity.add + remove 4 traits, 1 query', function* () {
    warmTraits();
    const traits = Array.from({ length: 4 }, () => trait({ value: 0 }));
    const world = createWorld();
    const entities = Array.from({ length: 10_000 }, () => world.spawn());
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
});

group('spawn throughput 10k @entity @lifecycle @spawn', () => {
  bench('spawn with no traits', function* () {
    warmTraits();
    const world = createWorld();

    yield {
      bench: () => {
        for (let i = 0; i < 10_000; i++) {
          world.spawn();
        }
      },
      snapshot: () => world.entities.length,
      after: () => world.reset(),
    };

    world.destroy();
  });

  bench('spawn with 1 trait', function* () {
    warmTraits();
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
    warmTraits();
    const world = createWorld();
    const traits = Array.from({ length: 8 }, () => trait({ value: 0 }));

    yield {
      bench: () => {
        for (let i = 0; i < 10_000; i++) world.spawn(...traits);
      },
      snapshot: () => world.query(...traits).length,
      after: () => world.reset(),
    };

    world.destroy();
  });
});

group('entity.has dispatch 10k @entity @has', () => {
  bench('entity.has', function* () {
    const world = createWorld();
    const entities: Entity[] = [];
    for (let i = 0; i < 10_000; i++) {
      entities.push(world.spawn(Position));
    }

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
    warmTraits();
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
    warmTraits();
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
    const entities: Entity[] = [];
    for (let i = 0; i < 10_000; i++) {
      entities.push(world.spawn(Position({ x: i })));
    }

    const result = yield () => {
      let sum = 0;
      for (let i = 0; i < entities.length; i++) {
        sum += entities[i].get(Position)!.x;
      }
      return sum;
    };

    world.destroy();
    return result;
  });

  bench('entity.get out', function* () {
    const world = createWorld();
    const entities: Entity[] = [];

    for (let i = 0; i < 10_000; i++) {
      entities.push(world.spawn(Position({ x: i })));
    }

    const out = entities[0].get(Position)!;

    const result = yield () => {
      let sum = 0;
      for (let i = 0; i < entities.length; i++) {
        sum += entities[i].get(Position, out)!.x;
      }
      return sum;
    };

    world.destroy();
    return result;
  });

  bench('entity.set', function* () {
    const world = createWorld();
    const entities: Entity[] = [];
    for (let i = 0; i < 10_000; i++) {
      entities.push(world.spawn(Position));
    }

    yield {
      bench: () => {
        for (let i = 0; i < entities.length; i++) {
          entities[i].set(Position, { x: i, y: i, z: i });
        }
      },
      snapshot: () => entities[entities.length - 1].get(Position),
    };

    world.destroy();
  });
});
