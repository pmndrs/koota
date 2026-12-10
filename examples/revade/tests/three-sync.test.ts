import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Euler, Object3D, Quaternion } from 'three';
import { createWorld, Movement, Transform } from '../src';
import { schedule } from '../src/frontends/react/schedule';
import { SceneObject } from '../src/frontends/react/traits';
import { AutoRotate } from '../src/motion/traits';

await test('the Three frontend copies the simulated position and XYZ rotation after movement', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const object = new Object3D();
  const entity = world.spawn(
    Transform({ position: [1, 2, 3] }),
    Movement({ velocity: [3, 0, 0] }),
    AutoRotate({ angle: 0.5 }),
    SceneObject(object)
  );
  for (const now of [0, 35]) {
    for (const system of schedule) system(world, now);
  }

  const angle = 0.5 + 1 / 30;
  const expected = new Quaternion().setFromEuler(new Euler(angle, angle, 0, 'XYZ'));
  const simulated = entity.get(Transform)!;
  assert.deepEqual(object.position.toArray(), [1.1, 2, 3]);
  assert.ok(object.quaternion.angleTo(expected) < 1e-7);
  assert.deepEqual(object.quaternion.toArray(), simulated.quaternion);
  object.position.set(0, 0, 0);
  object.quaternion.identity();
  assert.deepEqual(entity.get(Transform), simulated);
});
