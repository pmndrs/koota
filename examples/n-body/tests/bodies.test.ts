import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BODY_COUNT, bodyActions, createWorld, repulsorActions } from '../src';
import { moveBodies, updateGravity } from '../src/bodies/systems';
import { Body, Orbiters } from '../src/bodies/traits';
import { visitBodies } from '../src/frontends/bodies';
import { handleRepulse } from '../src/repulsors/systems';
import { Time } from '../src/time/traits';

await test('gravity pulls the center and both orbiters toward each other once per step', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Time, { delta: 0.5 });

  // Each orbiter is 100 units from the center and 200 from the other orbiter.
  const center = world.spawn(Body({ mass: 12500 }), Orbiters);
  const orbiters = center.get(Orbiters)!;
  orbiters.resize(2);
  orbiters.columns.position.set([60, 80, -60, -80]);
  orbiters.columns.mass.set([50000, 100000]);

  updateGravity(world);
  updateGravity(world);

  assert.deepEqual(center.get(Body)!.velocity, [-3, -4]);
  assert.deepEqual([...orbiters.columns.velocity.subarray(0, 4)], [-2.25, -3, 1.5, 2]);
});

await test('changing the body count preserves existing orbits and ignores repulsors', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { initialize, setCount } = bodyActions(world);
  const center = initialize();
  const orbiters = center.get(Orbiters)!;
  assert.equal(orbiters.count, BODY_COUNT - 1);
  const position = orbiters.columns.position.slice(0, 2);
  const velocity = orbiters.columns.velocity.slice(0, 2);
  const repulsor = repulsorActions(world).spawn({ x: 10, y: 20 });

  for (const count of [5000, 100]) {
    setCount(count);
    assert.equal(orbiters.count, count - 1);
    assert.deepEqual(orbiters.columns.position.slice(0, 2), position);
    assert.deepEqual(orbiters.columns.velocity.slice(0, 2), velocity);
  }

  setCount(1);
  assert.equal(orbiters.count, 0);
  assert.equal(world.query(Body).length, 2);
  assert.ok(center.isAlive());
  assert.ok(repulsor.isAlive());
});

await test('a blast moves both kinds of body and expires independently', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Time, { delta: 0.1 });
  const center = world.spawn(Body({ position: [-80, 0], mass: 2 }), Orbiters);
  const orbiters = center.get(Orbiters)!;
  orbiters.resize(1);
  orbiters.columns.position[0] = 80;
  orbiters.columns.mass[0] = 1;
  const blast = repulsorActions(world).spawn({ x: 0, y: 0 });

  handleRepulse(world);
  moveBodies(world);
  const positions: number[] = [];
  visitBodies(world, ({ columns, count }) => {
    for (let i = 0; i < count; i++) positions.push(columns.position[i * 2]);
  });
  assert.deepEqual(positions, [-205, 330, 0]);

  blast.set(Body, { radius: 5 });
  handleRepulse(world);
  assert.equal(blast.isAlive(), false);
  assert.equal(orbiters.count, 1);
  assert.equal(center.isAlive(), true);
});
