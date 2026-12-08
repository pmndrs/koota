import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vec3 } from 'math';
import { flockSettings } from '../src/boids/config';
import { updateNeighbors } from '../src/boids/systems';
import { boidActions, createWorld, NeighborOf, Position, runSchedule, Velocity } from '../src';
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
  updateNeighbors(world);
  assert.deepEqual(a.targetsFor(NeighborOf), [b]);

  flockSettings.maxNeighbors = 0;
  updateNeighbors(world);
  assert.deepEqual(a.targetsFor(NeighborOf), []);
  assert.deepEqual(b.targetsFor(NeighborOf), []);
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
  setCount(0);
  runSchedule(world);
  assert.equal(world.query(Position, Velocity).length, 0);
  setCount(3);
  runSchedule(world);
  assert.equal(world.query(Position, Velocity).length, 3);
});
