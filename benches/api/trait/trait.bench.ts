import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, R, trait } from 'koota';
import { vec3 } from 'math';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';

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

    assert.equal(sum, (COUNT * (COUNT - 1)) / 2);
    world.destroy();
    return { snapshot: sum };
  });

  bench('entity.set', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    let frame = 0;

    yield {
      step: () => {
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
      step: () => {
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
    return { snapshot: sum };
  });

  bench('entity.set', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    const value = vec3.create();
    let frame = 0;

    yield {
      step: () => {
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

  bench('each integrate', { batch: true }, function* () {
    warmWalks();
    const world = createWorld();
    for (let i = 0; i < COUNT; i++) world.spawn(Position, Velocity);
    const query = world.query(Position, R(Velocity));
    // The math helpers take arrays, so each tuple is copied out, and the result back in.
    const p = vec3.create();
    const v = vec3.create();
    let frames = 0;

    yield {
      step: () => {
        frames++;
        query.each((position, velocity) => {
          vec3.scaleAndAdd(p, position.value.read(p), velocity.value.read(v), 0.5);
          position.value.write(p);
        });
      },
      // Read through tables so the measured walk stays the only each callback on this query.
      snapshot: () => {
        let y = 0;
        for (const { table } of query.tables()) {
          const [position] = table.columns;
          const count = table.count;
          for (let row = 0; row < count; row++) y += position.value[row * 3 + 1];
        }
        assert.equal(y, COUNT * frames);
        return COUNT;
      },
    };
    world.destroy();
  });
});
