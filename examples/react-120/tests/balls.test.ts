import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Ball,
  ballActions,
  Bounds,
  createWorld,
  Dragging,
  inputActions,
  Position,
  runSchedule,
  Scale,
  ScaleSpring,
  Velocity,
  WobbleCooldown,
  WobblesOnIdle,
} from '../src';
import { updateBallCollision } from '../src/balls/systems';
import { Time } from '../src/time/traits';

await test('balls spawn inside the viewport, including their radius', (t) => {
  const world = createWorld({ width: 375, height: 667 });
  t.after(() => world.destroy());
  ballActions(world).initialize();
  const balls = world.query(Ball, Position);
  assert.equal(balls.length, 1000);
  for (const entity of balls) {
    const { radius } = entity.get(Ball)!;
    const { x, y } = entity.get(Position)!;
    assert.ok(x >= radius && x <= 375 - radius);
    assert.ok(y >= radius && y <= 667 - radius);
  }
});

await test('a ball stays centered along an axis too narrow for its diameter', (t) => {
  const world = createWorld({ width: 8, height: 100 });
  t.after(() => world.destroy());
  const ball = ballActions(world).spawn();
  assert.equal(ball.get(Position)!.x, 4);
  world.set(Bounds, { width: 6, height: 4 });
  runSchedule(world, 0);
  assert.deepEqual(ball.get(Position), { x: 3, y: 2 });
});

await test('the shared schedule separates overlapping balls and bounces a ball off a wall', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { spawn } = ballActions(world);
  const a = spawn();
  const b = spawn();
  const edge = spawn();
  a.set(Position, { x: 120, y: 110 });
  b.set(Position, { x: 133, y: 116 });
  b.set(Ball, { radius: 20 });
  edge.set(Position, { x: 4, y: 260 });
  edge.set(Velocity, { x: -5 });
  world.set(Time, { current: 0 });

  runSchedule(world, 16);

  const small = a.get(Velocity)!;
  const large = b.get(Velocity)!;
  assert.ok(small.x < 0 && small.y < 0);
  assert.ok(large.x > 0 && large.y > 0);
  assert.ok(Math.abs(small.x + 4 * large.x) < 1e-9);
  assert.equal(edge.get(Position)!.x, 10);
  assert.ok(edge.get(Velocity)!.x > 0);
});

await test('a scaled ball can reach past a smaller ball to hit another', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const small = world.spawn(Ball, Position({ x: 100, y: 100 }), Velocity);
  const clear = world.spawn(Ball({ radius: 4 }), Position({ x: 125, y: 180 }), Velocity);
  const large = world.spawn(Ball, Position({ x: 150, y: 100 }), Velocity, Scale({ value: 5 }));
  world.set(Time, { delta: 1 / 60 });

  updateBallCollision(world);

  // The 10 px overlap gives a relative impulse of 500, split by the 1:25 area ratio.
  assert.ok(Math.abs(small.get(Velocity)!.x + (500 * 25) / 26) < 1e-9);
  assert.ok(Math.abs(large.get(Velocity)!.x - 500 / 26) < 1e-9);
  assert.deepEqual(clear.get(Velocity), { x: 0, y: 0 });
});

await test('one ball can be held at a time and it keeps its momentum on release', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { grab, move, release } = inputActions(world);
  const { spawn } = ballActions(world);
  const ball = spawn();
  const other = spawn();
  ball.set(Position, { x: 120, y: 100 });
  other.set(Position, { x: 500, y: 500 });
  assert.ok(grab(ball, { x: 124, y: 98 }, ball.get(Position)!));
  assert.equal(grab(other, { x: 500, y: 500 }, other.get(Position)!), false);
  move(ball, { x: 144, y: 108 });
  move(other, { x: 0, y: 0 });
  release(other);
  world.set(Time, { current: 0 });
  runSchedule(world, 16);
  assert.deepEqual(ball.get(Position), { x: 140, y: 110 });
  assert.deepEqual(other.get(Position), { x: 500, y: 500 });

  release(ball);
  assert.ok(grab(other, { x: 500, y: 500 }, other.get(Position)!));
  release(ball);
  assert.ok(other.has(Dragging));
  runSchedule(world, 32);
  assert.ok(ball.get(Position)!.x > 140);
  assert.ok(ball.get(Position)!.y > 110);
});

await test('the spring eases from the scale set by its caller', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const ball = ballActions(world).spawn();
  ball.set(Scale, { value: 1.5 });
  world.set(Time, { current: 0 });
  runSchedule(world, 16);
  const scale = ball.get(Scale)!.value;
  assert.ok(scale > 1 && scale < 1.5);
});

await test('an idle ball wobbles when its stagger starts and waits for its cooldown', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const ball = ballActions(world).spawn();
  ball.set(Position, { x: 80, y: 80 });
  ball.add(WobblesOnIdle({ startsAt: Infinity }));
  runSchedule(world, 0);
  assert.equal(ball.get(Scale)!.value, 1);
  assert.equal(ball.has(WobbleCooldown), false);

  ball.set(WobblesOnIdle, { startsAt: 0 });
  world.set(Time, { current: 0 });
  runSchedule(world, 16);
  assert.ok(ball.get(Scale)!.value > 1);
  assert.equal(ball.get(WobbleCooldown)!.remaining, 4);
  world.set(Time, { current: 0 });
  runSchedule(world, 16);
  assert.ok(ball.get(WobbleCooldown)!.remaining < 4);

  ball.set(WobbleCooldown, { remaining: 0.001 });
  ball.set(Scale, { value: 1 });
  ball.set(ScaleSpring, { velocity: 0 });
  world.set(Time, { current: 0 });
  runSchedule(world, 16);
  assert.ok(ball.get(Scale)!.value > 1);
  assert.equal(ball.get(WobbleCooldown)!.remaining, 4);
});
