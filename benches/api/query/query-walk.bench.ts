import { assert, bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, trait, type Entity } from 'koota';
import { warmWalks } from '../../warm-walks';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

const Position = trait({ x: 0, y: 0 });
const Velocity = trait({ x: 0, y: 0 });
const Time = trait({ delta: 1 });
const Dirty = trait();

function integrate(position: { x: number; y: number }, velocity: { x: number; y: number }) {
  position.x += velocity.x;
  position.y += velocity.y;
}

/** Walks 10k entities with the view iterator and with each. */
group('entity walk 10k @query @query-walk', () => {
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

/** Integrates velocity into position for 10k entities with each access style. */
group('movement 10k @query @query-walk @movement', () => {
  const setup = (packed = false) => {
    const world = createWorld();
    const positionTrait = packed ? trait({ x: 0, y: 0 }, { storage: 'table' }) : Position;
    const velocityTrait = packed ? trait({ x: 0, y: 0 }, { storage: 'table' }) : Velocity;
    const entities = Array.from({ length: 10_000 }, (_, i) =>
      world.spawn(positionTrait({ x: i }), velocityTrait({ x: 1, y: 2 }))
    );
    const query = createQuery(positionTrait, velocityTrait);
    const checksum = (passes: number) => {
      assert(passes > 0, 'Expected at least one movement pass');
      let sum = 0;
      for (let i = 0; i < entities.length; i++) {
        const position = entities[i].get(positionTrait)!;
        assert.equal(position.x, i + passes);
        assert.equal(position.y, 2 * passes);
        sum += position.x - passes;
      }
      world.destroy();
      return sum;
    };
    return { world, query, checksum };
  };

  bench('for of + get + set', function* () {
    const { world, query, checksum } = setup();
    let passes = 0;
    yield () => {
      for (const entity of world.query(query)) {
        const position = entity.get(Position)!;
        const velocity = entity.get(Velocity)!;
        entity.set(Position, { x: position.x + velocity.x, y: position.y + velocity.y });
      }
      passes++;
    };
    return checksum(passes);
  });

  function movementWalks(packed: boolean) {
    const prefix = packed ? 'table / ' : '';
    bench(prefix + 'each', function* () {
      warmWalks();
      const { world, query, checksum } = setup(packed);
      let passes = 0;
      yield () => {
        world.query(query).each(integrate);
        passes++;
      };
      return checksum(passes);
    });

    bench(prefix + 'getPages loop', function* () {
      const { world, query, checksum } = setup(packed);
      let passes = 0;
      yield () => {
        for (const page of world.query(query).getPages()) {
          const [position, velocity] = page.stores;
          if (page.start !== undefined) {
            const end = page.start + page.count;
            for (let row = page.start; row < end; row++) {
              position.x[row] += velocity.x[row];
              position.y[row] += velocity.y[row];
            }
          } else {
            const [pi, vi] = page.indices;
            for (let i = 0; i < pi.length; i++) {
              position.x[pi[i]] += velocity.x[vi[i]];
              position.y[pi[i]] += velocity.y[vi[i]];
            }
          }
        }
        passes++;
      };
      return checksum(passes);
    });
  }
  movementWalks(false);
  movementWalks(true);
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
