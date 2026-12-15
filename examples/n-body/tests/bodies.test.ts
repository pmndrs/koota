import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BODY_COUNT, bodyActions, createWorld, repulsorActions } from '../src';
import { updateGravity } from '../src/bodies/systems';
import {
  Acceleration,
  Circle,
  IsCentralMass,
  IsOrbiter,
  Mass,
  Position,
  Velocity,
} from '../src/bodies/traits';
import { Time } from '../src/time/traits';

await test('gravity pulls the center and both orbiters toward each other once per step', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Time, { delta: 0.5 });

  // Each orbiter is 100 units from the center and 200 from the other orbiter.
  const body = [Velocity, Circle, Acceleration] as const;
  const center = world.spawn(IsCentralMass, Position, Mass({ value: 12500 }), ...body);
  const a = world.spawn(IsOrbiter, Position({ xy: [60, 80] }), Mass({ value: 50000 }), ...body);
  const b = world.spawn(IsOrbiter, Position({ xy: [-60, -80] }), Mass({ value: 100000 }), ...body);

  updateGravity(world);
  updateGravity(world);

  assert.deepEqual(center.get(Velocity)!.xy, [-3, -4]);
  assert.deepEqual(a.get(Velocity)!.xy, [-2.25, -3]);
  assert.deepEqual(b.get(Velocity)!.xy, [1.5, 2]);
});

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
