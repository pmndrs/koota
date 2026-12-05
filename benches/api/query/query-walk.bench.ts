import { assert, bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, Global, Read, trait, type Entity } from 'koota';
import { warmWalks } from '../../warm-walks';
import { warmArchetypes } from '../../warm-archetypes';

const Position = trait({ x: 0, y: 0 });
const Velocity = trait({ x: 0, y: 0 });
const Time = trait({ delta: 1 });
const Dirty = trait();

type Columns = { x: number[]; y: number[] };

function integrateRow(position: Columns, velocity: Columns, row: number) {
  position.x[row] += velocity.x[row];
  position.y[row] += velocity.y[row];
}

function integrate(position: { x: number; y: number }, velocity: { x: number; y: number }) {
  position.x += velocity.x;
  position.y += velocity.y;
}

/** Walks 10k entities with the view iterator and with each. */
group('entity walk 10k @query @query-walk', () => {
  const setup = () => {
    const world = createWorld();
    for (let i = 0; i < 10_000; i++) world.spawn(Position({ x: i }), Velocity);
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
    const seen: number[] = Array.from({ length: 10_000 }, () => 0);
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
    const positionTrait = packed ? trait({ x: 0, y: 0 }).setStorage('table') : Position;
    const velocityTrait = packed ? trait({ x: 0, y: 0 }).setStorage('table') : Velocity;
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

    bench(prefix + 'eachRow', function* () {
      const { world, query, checksum } = setup(packed);
      let passes = 0;
      yield () => {
        world.query(query).eachRow(integrateRow);
        passes++;
      };
      return checksum(passes);
    });
  }
  movementWalks(false);
  movementWalks(true);

  bench('each with a world trait', function* () {
    warmWalks();
    const { world, checksum } = setup();
    world.add(Time);
    const query = createQuery(Position, Velocity, Global(Time));
    let passes = 0;
    yield () => {
      world.query(query).each((position, velocity, time) => {
        position.x += velocity.x * time.delta;
        position.y += velocity.y * time.delta;
      });
      passes++;
    };
    return checksum(passes);
  });

  bench('each with a read world trait', function* () {
    warmWalks();
    const { world, checksum } = setup();
    world.add(Time);
    const query = createQuery(Position, Velocity, Read(Global(Time)));
    let passes = 0;
    yield () => {
      world.query(query).each((position, velocity, time) => {
        position.x += velocity.x * time.delta;
        position.y += velocity.y * time.delta;
      });
      passes++;
    };
    return checksum(passes);
  });
});

/** Sheds a tag from every entity of the walked query, which defers each removal to the next run. */
group('shed tag in each @query @query-walk @removal', () => {
  for (const [count, walks] of [
    [1, 1000],
    [1000, 1],
  ] as const) {
    bench(`${count} per walk x${walks}`, function* () {
      warmWalks();
      warmArchetypes();
      const world = createWorld();
      const entities = Array.from({ length: count }, () => world.spawn(Position, Dirty));
      const query = createQuery(Position, Dirty);
      const shed = (_position: unknown, entity: Entity) => {
        entity.remove(Dirty);
      };
      let left = 0;
      yield () => {
        for (let w = 0; w < walks; w++) {
          world.query(query).each(shed);
          // Reading the query commits the removals before the tag returns.
          left += world.query(query).length;
          for (let i = 0; i < count; i++) entities[i].add(Dirty);
        }
      };
      world.destroy();
      return left;
    });
  }
});
