import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, R, trait } from 'koota';
import { vec3 } from 'math';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';
import { warmArchetypes } from '../../warm-archetypes';

/**
 * The entity and walk benches use traits of plain fields. These cover the other two ways a trait
 * stores its value: one object per entity, and a tuple field.
 */
group(`object traits ${COUNT} @trait @accessor`, () => {
  const Position = trait(() => ({ x: 0, y: 0, z: 0 }));

  bench('entity.get', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, x) =>
      world.spawn(Position({ x, y: 0, z: 0 }))
    );

    const sum = yield () => {
      let sum = 0;
      for (const entity of entities) sum += entity.get(Position)!.x;
      return sum;
    };

    bench('entity.set changed', function* () {
      const world = createWorld();
      const entities = Array.from({ length: 10_000 }, () => world.spawn(Position));
      let frame = 0;

      yield {
        bench: () => {
          frame ^= 1;
          for (const entity of entities) entity.set(Position, { x: frame, y: frame, z: frame });
        },
        snapshot: () => {
          assert.equal(entities[9999].get(Position), { x: frame, y: frame, z: frame });
          return entities.length;
        },
      };
      world.destroy();
    });

    bench('spawn defaults', function* () {
      warmArchetypes();
      const world = createWorld();

      yield {
        bench: () => {
          for (let i = 0; i < 10_000; i++) world.spawn(Position);
        },
        snapshot: () => world.query(Position).length,
        after: () => world.reset(),
      };
      world.destroy();
    });

    bench('query.each read', function* () {
      warmWalks();
      const world = createWorld();
      for (let x = 0; x < 10_000; x++) world.spawn(Position({ x, y: 0, z: 0 }), Total);
      const query = world.query(Position, Total);
      let frames = 0;

      yield {
        bench: () => {
          frames++;
          query.each((position, total) => {
            total.value += position.x;
          });
        },
        snapshot: () => {
          assert.equal(query.toArray()[9999]!.get(Total), { value: 0.5 + 9999 * frames });
          return query.length;
        },
      };
      world.destroy();
    });

    for (const tracked of [false, true]) {
      bench(`query.each ${tracked ? 'tracked' : 'untracked'}`, function* () {
        warmWalks();
        const world = createWorld();
        for (let i = 0; i < 10_000; i++) world.spawn(Position);
        const query = world.query(Position);
        let notifications = 0;
        if (tracked) world.onChange(Position, () => notifications++);

        yield {
          bench: () => {
            query.each((position) => {
              position.x++;
            });
          },
          snapshot: () => {
            const x = query.first!.get(Position)!.x;
            assert.equal(query.toArray()[9999]!.get(Position), { x, y: 0, z: 0 });
            if (tracked) assert.equal(notifications, x * query.length);
            return query.length;
          },
        };
        world.destroy();
      });
    }
  });

  bench('entity.set', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    let frame = 0;

    yield {
      bench: () => {
        frame ^= 1;
        for (const entity of entities) entity.set(Position, { x: frame, y: frame, z: frame });
      },
      snapshot: () => {
        assert.equal(entities[COUNT - 1].get(Position), { x: frame, y: frame, z: frame });
        return entities.length;
      },
    };
    world.destroy();
  });

  bench('each update', function* () {
    warmWalks();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    const query = world.query(Position);
    let frames = 0;

    yield {
      bench: () => {
        frames++;
        query.each((position) => {
          position.x++;
        });
      },
      snapshot: () => {
        assert.equal(entities[COUNT - 1].get(Position), { x: frames, y: 0, z: 0 });
        return query.length;
      },
    };
    world.destroy();
  });
});

group(`vec3 tuple fields ${COUNT} @trait @tuple`, () => {
  // vec3 data stored as one interleaved tuple column.
  const Position = trait({ value: vec3.create() });
  const Velocity = trait({ value: vec3.fromValues(1, 2, 3) });

  bench('entity.get', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, x) =>
      world.spawn(Position({ value: [x, 0, 0] }))
    );

    const sum = yield () => {
      let sum = 0;
      for (const entity of entities) sum += entity.get(Position)!.value[0];
      return sum;
    };

    assert.equal(sum, (COUNT * (COUNT - 1)) / 2);
    world.destroy();
    return sum;
  });

  bench('entity.set', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    const value = vec3.create();
    let frame = 0;

    yield {
      bench: () => {
        frame ^= 1;
        vec3.set(value, frame, frame, frame);
        for (const entity of entities) entity.set(Position, { value });
      },
      snapshot: () => {
        assert.equal(entities[COUNT - 1].get(Position)!.value, [frame, frame, frame]);
        return entities.length;
      },
    };
    world.destroy();
  });

  bench('each integrate', function* () {
    warmWalks();
    const world = createWorld();
    for (let i = 0; i < COUNT; i++) world.spawn(Position, Velocity);
    const query = world.query(Position, R(Velocity));
    let frames = 0;

    yield {
      bench: () => {
        frames++;
        query.each((position, velocity) => {
          vec3.scaleAndAdd(position.value, position.value, velocity.value, 0.5);
        });
      },
      // Read through eachRow so the measured walk stays the only each callback on this query.
      snapshot: () => {
        let y = 0;
        query.eachRow((position, _velocity, row) => {
          y += position.value[row * 3 + 1];
        });
        assert.equal(y, COUNT * frames);
        return COUNT;
      },
    };
    world.destroy();
  }).batch(true);
});
