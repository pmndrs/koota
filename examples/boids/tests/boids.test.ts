import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Entity } from 'koota';
import { vec3 } from 'math';
import { flockSettings } from '../src/boids/config';
import { rebuildNeighborGrid, updateNeighbors } from '../src/neighbors/systems';
import {
  boidActions,
  createWorld,
  NeighborGrid,
  NeighborOf,
  Position,
  runSchedule,
  Velocity,
} from '../src';
import { Time } from '../src/time/traits';

await test('coincident boids separate and an isolated stationary boid reaches cruising speed', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { spawn } = boidActions(world);
  const a = spawn([0, 0, 0], [0, 12, 0]);
  const b = spawn([0, 0, 0], [0, 12, 0]);
  const lone = spawn([100, 0, 0], [0, 0, 0]);

  world.set(Time, { current: performance.now() - 40 });
  runSchedule(world);

  assert.ok(vec3.distance(a.get(Position)!.value, b.get(Position)!.value) > 0);
  assert.equal(vec3.length(lone.get(Velocity)!.value), flockSettings.minSpeed);
});

await test('a zero neighbor limit clears existing relations', (t) => {
  const world = createWorld();
  const previousLimit = flockSettings.maxNeighbors;
  t.after(() => {
    flockSettings.maxNeighbors = previousLimit;
    world.destroy();
  });
  const { spawn } = boidActions(world);
  const a = spawn([0, 0, 0]);
  const b = spawn([1, 0, 0]);
  rebuildNeighborGrid(world);
  updateNeighbors(world);
  assert.deepEqual(a.targetsFor(NeighborOf), [b]);

  flockSettings.maxNeighbors = 0;
  updateNeighbors(world);
  assert.deepEqual(a.targetsFor(NeighborOf), []);
  assert.deepEqual(b.targetsFor(NeighborOf), []);
});

await test('neighbor relations change only when a boid enters or leaves range', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { spawn } = boidActions(world);
  const source = spawn([-1, 0, 0]);
  const stays = spawn([-40, 0, 0]);
  const leaves = spawn([38, 0, 0]);
  const enters = spawn([-1, 0, 40]);
  rebuildNeighborGrid(world);
  updateNeighbors(world);
  assert.deepEqual(new Set(source.targetsFor(NeighborOf)), new Set([stays, leaves]));

  const changes: Array<[string, Entity | undefined]> = [];
  world.onAdd(NeighborOf, (entity, target) => {
    if (entity === source) changes.push(['add', target]);
  });
  world.onRemove(NeighborOf, (entity, target) => {
    if (entity === source) changes.push(['remove', target]);
  });
  updateNeighbors(world);
  assert.deepEqual(changes, []);

  leaves.set(Position, { value: [40, 0, 0] });
  enters.set(Position, { value: [-1, 0, 39] });
  rebuildNeighborGrid(world);
  updateNeighbors(world);
  assert.deepEqual(changes, [
    ['remove', leaves],
    ['add', enters],
  ]);
  assert.deepEqual(new Set(source.targetsFor(NeighborOf)), new Set([stays, enters]));
});

await test('a crowded flock selects the first neighbors in range up to the cap', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { spawn } = boidActions(world);
  // Each flock straddles cell boundaries, with open space between the two flocks.
  for (let i = 0; i < 50; i++) {
    const x = (i % 5) * 19 - 41;
    const y = Math.floor(i / 5) - 5;
    spawn([x, y, 0]);
    spawn([x + 320, y - 320, 0]);
  }
  rebuildNeighborGrid(world);
  updateNeighbors(world);

  const boids = world.query(Position, Velocity).map((entity) => ({
    entity,
    position: entity.get(Position)!.value,
  }));
  for (const boid of boids) {
    const expected = boids
      .filter(
        (other) =>
          other !== boid &&
          vec3.distance(other.position, boid.position) < flockSettings.neighborRadius
      )
      .slice(0, flockSettings.maxNeighbors)
      .map((other) => other.entity);
    assert.deepEqual(new Set(boid.entity.targetsFor(NeighborOf)), new Set(expected));
  }
});

await test('changing flock size preserves survivors and can repopulate an empty flock', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { spawn, setCount } = boidActions(world);
  const first = spawn();
  setCount(5);
  setCount(5);
  const flock = world.query(Position, Velocity).toArray();
  assert.equal(flock.length, 5);
  assert.ok(flock.includes(first));
  setCount(1);
  const survivors = world.query(Position, Velocity).toArray();
  assert.equal(survivors.length, 1);
  assert.ok(flock.includes(survivors[0]));
  runSchedule(world);
  assert.deepEqual(
    world.get(NeighborGrid)!.boids.map((boid) => boid.entity),
    survivors
  );
  setCount(0);
  runSchedule(world);
  assert.equal(world.query(Position, Velocity).length, 0);
  assert.deepEqual(world.get(NeighborGrid)!.boids, []);
  setCount(3);
  runSchedule(world);
  assert.equal(world.query(Position, Velocity).length, 3);
  assert.equal(world.get(NeighborGrid)!.boids.length, 3);
});
