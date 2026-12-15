import { assert, bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, f32, Global, Read, trait, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

const Position = trait({ x: 0, y: 0 });
const Velocity = trait({ x: 0, y: 0 });
const Time = trait({ delta: 1 });
const Dirty = trait();

/** Walks every entity with the view iterator and with each. */
group(`entity walk ${COUNT} @query @query-walk`, () => {
  const setup = () => {
    const world = createWorld();
    for (let i = 0; i < COUNT; i++) world.spawn(Position({ x: i }), Velocity);
    const query = createQuery(Position, Velocity);
    return { world, query };
  };

  bench('view for of', function* () {
    const { world, query } = setup();
    let sum = 0;
    yield () => {
      sum = 0;
      for (const entity of world.query(query)) sum = (sum + entity) | 0;
    };
    world.destroy();
    return sum;
  });

  bench('view each', function* () {
    warmWalks();
    const { world, query } = setup();
    // The walk records each entity by its place in the list. A total kept in a variable outside
    // the callback would make every step wait on the one before it and hide the walk.
    const seen: number[] = Array.from({ length: COUNT }, () => 0);
    yield () => {
      world.query(query).each((_position, _velocity, entity, i) => {
        seen[i] = entity;
      });
    };
    world.destroy();
    return seen.reduce((sum, entity) => (sum + entity) | 0, 0);
  });
});

/** Integrates velocity into position with each access style. */
group(`movement ${COUNT} @query @query-walk @movement`, () => {
  const setup = () => {
    const world = createWorld();
    // The steps are fractions so the columns hold floats, as an app's do. A column that only
    // ever held integers is read another way.
    for (let i = 0; i < COUNT; i++) {
      world.spawn(Position({ x: i }), Velocity({ x: 0.5, y: 0.25 }));
    }
    const query = createQuery(Position, Velocity);
    // x advances by a half and y by a quarter per step, so x - 2y is the spawn index whatever
    // the number of steps.
    const checksum = () => {
      let sum = 0;
      world.query(query).each((position) => {
        sum = (sum + position.x - 2 * position.y) | 0;
      });
      world.destroy();
      return sum;
    };
    return { world, query, checksum };
  };

  bench('for of + get + set', function* () {
    const { world, query, checksum } = setup();
    yield () => {
      for (const entity of world.query(query)) {
        const position = entity.get(Position)!;
        const velocity = entity.get(Velocity)!;
        entity.set(Position, { x: position.x + velocity.x, y: position.y + velocity.y });
      }
    };
    return checksum();
  });

  bench('each', function* () {
    warmWalks();
    const { world, query, checksum } = setup();
    yield () => {
      world.query(query).each((position, velocity) => {
        position.x += velocity.x;
        position.y += velocity.y;
      });
    };
    return checksum();
  }).batch(true);

  bench('each with a world trait', function* () {
    warmWalks();
    const { world, checksum } = setup();
    world.add(Time);
    const query = createQuery(Position, Velocity, Global(Time));
    yield () => {
      world.query(query).each((position, velocity, time) => {
        position.x += velocity.x * time.delta;
        position.y += velocity.y * time.delta;
      });
    };
    return checksum();
  }).batch(true);

  bench('each with read terms', function* () {
    warmWalks();
    const { world, checksum } = setup();
    world.add(Time);
    const query = createQuery(Position, Read(Velocity, Global(Time)));
    yield () => {
      world.query(query).each((position, velocity, time) => {
        position.x += velocity.x * time.delta;
        position.y += velocity.y * time.delta;
      });
    };
    return checksum();
  }).batch(true);

  bench('eachRow', function* () {
    const { world, query, checksum } = setup();
    yield () => {
      world.query(query).eachRow((position, velocity, row) => {
        position.x[row] += velocity.x[row];
        position.y[row] += velocity.y[row];
      });
    };
    return checksum();
  });

  bench('eachRow with read terms', function* () {
    const { world, checksum } = setup();
    world.add(Time);
    const query = createQuery(Position, Read(Velocity, Global(Time)));
    yield () => {
      world.query(query).eachRow((position, velocity, time, row) => {
        position.x[row] += velocity.x[row] * time.delta;
        position.y[row] += velocity.y[row] * time.delta;
      });
    };
    return checksum();
  });

  bench('tables with read terms', function* () {
    const { world, checksum } = setup();
    world.add(Time);
    const query = createQuery(Position, Read(Velocity, Global(Time)));
    yield () => {
      world.defer(() => {
        for (const [position, velocity, time, { count }] of world.query(query).tables()) {
          for (let row = 0; row < count; row++) {
            position.x[row] += velocity.x[row] * time.delta;
            position.y[row] += velocity.y[row] * time.delta;
          }
        }
      });
    };
    return checksum();
  });
});

/** The same counted loop over two interleaved float32 columns. */
group(`typed movement ${COUNT} @query-walk @table-loop`, () => {
  function move(
    position: { xy: Float32Array },
    velocity: { xy: ArrayLike<number> },
    { count }: { count: number }
  ) {
    const p = position.xy;
    const v = velocity.xy;
    for (let i = 0; i < count * 2; i++) p[i] += v[i];
  }

  bench('hand-written arrays', function* () {
    const position = { xy: new Float32Array(COUNT * 2) };
    const velocity = { xy: new Float32Array(COUNT * 2).fill(0.5) };
    const table = { count: COUNT };
    let steps = 0;
    yield () => {
      move(position, velocity, table);
      steps++;
    };
    assert.equal(position.xy[COUNT * 2 - 1], steps * 0.5);
    return COUNT;
  }).batch(true);

  bench('tables', function* () {
    const world = createWorld();
    const Position = trait({ xy: f32([0, 0]) });
    const Velocity = trait({ xy: f32([0.5, 0.5]) });
    const moving = world.query(Position, Read(Velocity));
    let last = world.spawn(Position, Velocity);
    for (let i = 1; i < COUNT; i++) last = world.spawn(Position, Velocity);
    const moveTables = () => {
      for (const entry of moving.tables()) move(...entry);
    };
    let steps = 0;
    yield () => {
      world.defer(moveTables);
      steps++;
    };
    assert.equal(last.get(Position)!.xy[1], steps * 0.5);
    world.destroy();
    return COUNT;
  }).batch(true);
});

/** Walks two traits while a subscriber watches one of them for changes. */
group(`observed walk ${COUNT} @query @query-walk @observed`, () => {
  for (const mode of ['read', 'update', 'read with Read'] as const) {
    bench(`each ${mode}`, function* () {
      warmWalks();
      const A = trait({ value: 0 });
      const B = trait({ value: 0 });
      // The walk sums into this trait, as a system would. Every value is a fraction so the
      // columns hold floats.
      const Total = trait({ value: 0.5 });
      const world = createWorld();
      const entities = Array.from({ length: COUNT }, (_, i) =>
        world.spawn(A({ value: i + 0.5 }), B({ value: i + 0.5 }), Total)
      );
      let changes = 0;
      world.onChange(A, () => changes++);
      let frames = 0;
      const walk =
        mode === 'update'
          ? () => {
              frames++;
              world.query(A, B, Total).each((a, b, total) => {
                total.value += ++a.value + ++b.value;
              });
            }
          : mode === 'read'
            ? () => {
                world.query(A, B, Total).each((a, b, total) => {
                  total.value += a.value + b.value;
                });
              }
            : () => {
                // A Read term tells the walk the observed trait is not written.
                world.query(Read(A, B), Total).each((a, b, total) => {
                  total.value += a.value + b.value;
                });
              };

      yield {
        bench: walk,
        snapshot: () => {
          assert.equal(entities[COUNT - 1].get(A), { value: COUNT - 0.5 + frames });
          assert.equal(entities[COUNT - 1].get(B), { value: COUNT - 0.5 + frames });
          assert.equal(changes, frames * COUNT);
          return COUNT;
        },
      };
      world.destroy();
    });
  }
});

/**
 * Sheds a tag from every entity of the walked query, which defers each removal to the next run.
 * The tag returns in a hook, outside the timing.
 */
group(`structural change in each ${COUNT} @query @query-walk @removal`, () => {
  bench('shed a tag from every entity', function* () {
    warmWalks();
    warmTraits();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position, Dirty));
    const query = createQuery(Position, Dirty);
    const shed = (_position: unknown, entity: Entity) => {
      entity.remove(Dirty);
    };
    yield {
      // Reading the query commits the removals.
      bench: () => {
        world.query(query).each(shed);
        return world.query(query).length;
      },
      after: () => {
        for (let i = 0; i < COUNT; i++) entities[i].add(Dirty);
      },
      snapshot: () => {
        const left = world.query(query).length;
        assert.equal(left, 0);
        return left;
      },
    };
    world.destroy();
  });
});
