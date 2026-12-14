import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, f32, R, trait } from 'koota';
import { mat4, vec3 } from 'math';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';

// Separate call sites let V8 specialize each system for its own query.
group(`typed vec3 translation ${COUNT} @tuple`, () => {
  const Position = trait({ value: f32(vec3.create()) });

  bench('each translate', function* () {
    warmWalks();
    const world = createWorld();
    const entity = world.spawn(Position);
    for (let i = 1; i < COUNT; i++) world.spawn(Position);
    const positions = world.query(Position);
    let frames = 0;
    yield {
      bench: () => {
        frames++;
        positions.each(({ value }) => {
          value[0]++;
          value[1]--;
        });
      },
      snapshot: () => {
        assert.equal(entity.get(Position)!.value[0], frames);
        return COUNT;
      },
    };
    world.destroy();
  }).batch(true);

  bench('view.get read translation', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, i) =>
      world.spawn(Position({ value: [i, 0, 0] }))
    );
    const positions = world.query(R(Position));
    const sum = yield () => {
      let result = 0;
      for (const entity of entities) {
        const { value } = positions.get(entity);
        result += value[0] + value[1] + value[2];
      }
      return result;
    };
    assert.equal(sum, (COUNT * (COUNT - 1)) / 2);
    world.destroy();
    return sum;
  });
});

group(`typed mat4 translation ${COUNT} @tuple`, () => {
  const Transform = trait({ value: f32(mat4.create()) });

  bench('each translate', function* () {
    warmWalks();
    const world = createWorld();
    const entity = world.spawn(Transform);
    for (let i = 1; i < COUNT; i++) world.spawn(Transform);
    const transforms = world.query(Transform);
    let frames = 0;
    yield {
      bench: () => {
        frames++;
        transforms.each(({ value }) => {
          value[12]++;
          value[13]--;
        });
      },
      snapshot: () => {
        assert.equal(entity.get(Transform)!.value[12], frames);
        return COUNT;
      },
    };
    world.destroy();
  }).batch(true);

  bench('view.get read translation', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, i) => {
      const value = mat4.create();
      value[12] = i;
      return world.spawn(Transform({ value }));
    });
    const transforms = world.query(R(Transform));
    const sum = yield () => {
      let result = 0;
      for (const entity of entities) {
        const { value } = transforms.get(entity);
        result += value[12] + value[13] + value[14];
      }
      return result;
    };
    assert.equal(sum, (COUNT * (COUNT - 1)) / 2);
    world.destroy();
    return sum;
  });
});
