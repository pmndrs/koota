import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorld } from 'koota';
import { Group, Mesh, Quaternion, Vector3 } from 'three';
import { captureRef } from '../src/frontends/react/capture-ref';
import { syncTransforms } from '../src/frontends/react/systems';
import { ColliderDebugRef, Ref } from '../src/frontends/react/traits';
import { Position, Rotation, Scale } from '../src/transform';

await test('mounted views follow the simulation while local offsets and collider orientation are preserved', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const entity = world.spawn(Position, Rotation, Scale);
  const model = new Group();
  const child = new Mesh();
  child.position.y = -1;
  model.add(child);
  const collider = new Mesh();
  captureRef(entity)(model);
  captureRef(entity, ColliderDebugRef)(collider);
  entity.get(Position)!.set(4, 2, 5);
  entity.get(Rotation)!.setFromAxisAngle(new Vector3(0, 1, 0), 1);
  entity.get(Scale)!.set(2, 3, 4);
  syncTransforms(world);
  assert.deepEqual(model.position.toArray(), [4, 2, 5]);
  assert.deepEqual(model.scale.toArray(), [2, 3, 4]);
  assert.ok(model.quaternion.equals(entity.get(Rotation)!));
  assert.equal(child.position.y, -1);
  assert.ok(collider.position.equals(model.position));
  assert.ok(collider.quaternion.equals(new Quaternion()));
});

await test('detaching a replaced or destroyed view leaves the current view intact', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const entity = world.spawn(Position);
  const detachOld = captureRef(entity)(new Group())!;
  const current = new Group();
  const detachCurrent = captureRef(entity)(current)!;
  detachOld();
  assert.equal(entity.get(Ref), current);
  entity.destroy();
  assert.doesNotThrow(detachCurrent);
});
