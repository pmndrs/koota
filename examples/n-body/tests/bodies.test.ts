import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BODY_COUNT, bodyActions, createWorld, repulsorActions } from '../src';
import { IsCentralMass, Mass, Position, Velocity } from '../src/bodies/traits';

await test('changing the body count preserves existing orbits and ignores repulsors', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { initialize, setCount } = bodyActions(world);
  const bodies = initialize();
  assert.equal(bodies.length, BODY_COUNT);
  const center = world.queryFirst(IsCentralMass)!;
  const orbiter = bodies.find((body) => body !== center)!;
  const position = orbiter.get(Position);
  const velocity = orbiter.get(Velocity);
  const repulsor = repulsorActions(world).spawn({ x: 10, y: 20 });

  setCount(5000);
  assert.equal(world.query(Mass).length, 5001);
  assert.deepEqual(orbiter.get(Position), position);
  assert.deepEqual(orbiter.get(Velocity), velocity);

  setCount(100);
  assert.equal(world.query(Mass).length, 101);
  assert.equal(world.queryFirst(IsCentralMass), center);
  assert.ok(repulsor.isAlive());

  setCount(1);
  assert.equal(world.query(Mass).length, 2);
  assert.ok(center.isAlive());
  assert.ok(repulsor.isAlive());
});
