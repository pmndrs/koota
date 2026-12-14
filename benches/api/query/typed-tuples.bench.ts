import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, f32, R, trait } from 'koota';
import { mat4, vec3 } from 'math';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';

for (const [name, initial, x] of [
  ['vec3', vec3.create(), 0],
  ['mat4', mat4.create(), 12],
] as const) {
  group(`typed ${name} translation ${COUNT} @tuple`, () => {
    const Transform = trait({ value: f32(initial) });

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
            value[x]++;
            value[x + 1]--;
          });
        },
        snapshot: () => {
          assert.equal(entity.get(Transform)!.value[x], frames);
          return COUNT;
        },
      };
      world.destroy();
    }).batch(true);

    bench('view.get read translation', function* () {
      const world = createWorld();
      const entities = Array.from({ length: COUNT }, (_, i) => {
        const value = [...initial] as typeof initial;
        value[x] = i;
        return world.spawn(Transform({ value }));
      });
      const transforms = world.query(R(Transform));
      const sum = yield () => {
        let result = 0;
        for (const entity of entities) {
          const { value } = transforms.get(entity);
          result += value[x]! + value[x + 1] + value[x + 2];
        }
        return result;
      };
      assert.equal(sum, (COUNT * (COUNT - 1)) / 2);
      world.destroy();
      return sum;
    });
  });
}
