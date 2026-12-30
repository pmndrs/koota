import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BODY_COUNT, bodyActions, createWorld, repulsorActions, runSchedule } from '../src';
import { GRAVITY } from '../src/bodies/config';
import { applyGravity } from '../src/bodies/systems';
import { Circle, IsCentralMass, IsOrbiter, Mass, Position, Velocity } from '../src/bodies/traits';
import { fadeRepulsors, repulseBodies } from '../src/repulsors/systems';
import { Time } from '../src/time/traits';

await test('gravity pulls every body toward the others', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Time, { delta: 1 });

  // Each orbiter is 100 units from the center and 200 from the other orbiter.
  const spawn = (x: number, y: number, mass: number) =>
    world.spawn(Position({ x, y }), Velocity, Mass({ value: mass }));
  const center = spawn(0, 0, 1.25);
  const a = spawn(60, 80, 5);
  const b = spawn(-60, -80, 10);
  center.add(IsCentralMass);

  applyGravity(world);

  for (const [body, x, y] of [
    [center, -3, -4],
    [a, -2.25, -3],
    [b, 1.5, 2],
  ] as const) {
    const velocity = body.get(Velocity)!;
    assert.ok(Math.hypot(velocity.x - x, velocity.y - y) < 1e-9, `${velocity.x}, ${velocity.y}`);
  }
});

await test('an orbiter stays close to its first distance from the center', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  bodyActions(world).setCount(2);
  const center = world.queryFirst(IsCentralMass)!;
  const orbiter = world.queryFirst(IsOrbiter)!;
  // At this speed the pull of the center bends the path into a circle.
  orbiter.set(Mass, { value: 1 });
  orbiter.set(Position, { x: 2000, y: 0 });
  orbiter.set(Velocity, { x: 0, y: Math.sqrt((GRAVITY * 12000) / 2000) });
  const distance = () => {
    const from = center.get(Position)!;
    const to = orbiter.get(Position)!;
    return Math.hypot(to.x - from.x, to.y - from.y);
  };

  for (let now = 0; now < 20000; now += 1000 / 60) {
    runSchedule(world, now);
    assert.ok(Math.abs(distance() - 2000) < 20, `${distance()} at ${now} ms`);
  }
});

await test('changing the body count keeps the center and ignores repulsors', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { initialize, setCount, clear } = bodyActions(world);
  initialize();
  const center = world.queryFirst(IsCentralMass)!;
  const orbiters = world.query(IsOrbiter);
  assert.equal(orbiters.length, BODY_COUNT - 1);
  const repulsor = repulsorActions(world).spawn({ x: 10, y: 20 });

  for (const count of [5000, 100, 1]) {
    setCount(count);
    assert.equal(orbiters.length, count - 1);
    assert.ok(center.isAlive());
    assert.ok(repulsor.isAlive());
  }

  clear();
  assert.equal(world.query(Mass).length, 0);
});

await test('new orbiters start around the center wherever it has moved', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { setCount } = bodyActions(world);
  setCount(1);
  world.queryFirst(IsCentralMass)!.set(Position, { x: 0, y: 5000 });

  setCount(100);
  for (const orbiter of world.query(IsOrbiter)) {
    const { y } = orbiter.get(Position)!;
    assert.ok(Math.abs(y - 5000) <= 100, `${y}`);
  }
});

await test('a repulsor pushes the bodies inside it and fades away', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Time, { delta: 0.1 });

  const spawn = (x: number, mass: number) =>
    world.spawn(Position({ x }), Velocity, Mass({ value: mass }));
  const heavy = spawn(-80, 2);
  const light = spawn(80, 1);
  const outside = spawn(200, 1);
  const repulsor = repulsorActions(world).spawn({ x: 0, y: 0 });

  repulseBodies(world);
  assert.deepEqual(heavy.get(Velocity), { x: -1250, y: 0 });
  assert.deepEqual(light.get(Velocity), { x: 2500, y: 0 });
  assert.deepEqual(outside.get(Velocity), { x: 0, y: 0 });
  assert.deepEqual(repulsor.get(Velocity), { x: 0, y: 0 });

  fadeRepulsors(world);
  assert.equal(repulsor.get(Circle)!.radius, 160);
  for (let step = 0; step < 100 && repulsor.isAlive(); step++) fadeRepulsors(world);
  assert.equal(repulsor.isAlive(), false);
  assert.ok(light.isAlive());
});
