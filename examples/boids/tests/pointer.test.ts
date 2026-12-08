import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Acceleration, boidActions, createWorld, Pointer, pointerActions } from '../src';
import { avoidPointer } from '../src/boids/systems';

await test('birds on either side of the pointer turn apart within its visible radius', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { spawn } = boidActions(world);
  const above = spawn([3, 5, 50], [12, 0, 0]);
  const below = spawn([3, 3, -50], [12, 0, 0]);
  const outside = spawn([3, 12, 0], [12, 0, 0]);

  avoidPointer(world);
  assert.deepEqual(above.get(Acceleration)!.value, [0, 0, 0]);

  const pointer = pointerActions(world);
  pointer.move({ clientX: 170, clientY: 46 }, { left: 20, top: 10, width: 240, height: 120 }, 20);
  assert.deepEqual(world.get(Pointer), { x: 5, y: 4, unitsPerPixel: 1 / 6 });
  avoidPointer(world);
  assert.ok(above.get(Acceleration)!.value[1] > 0);
  assert.ok(below.get(Acceleration)!.value[1] < 0);
  assert.deepEqual(outside.get(Acceleration)!.value, [0, 0, 0]);

  pointer.clear();
  assert.equal(world.has(Pointer), false);
});
