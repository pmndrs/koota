import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BlackHole } from '../src/black-holes/traits';
import { Acceleration, Mass, Position, Velocity } from '../src/bodies/traits';
import { measureGalaxy } from '../src/measurements/systems';
import { Measurements } from '../src/measurements/traits';
import { Star } from '../src/stars/traits';
import { Time } from '../src/time/traits';
import { createWorld } from '../src/world';

await test('rotation sets how fast the stars orbit against the circular speed', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  // A ring of stars 2 kpc out in a tilted plane. The pull on each would hold a circular orbit at
  // 0.2 kpc/Myr and they go around at 0.16
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const along = [Math.cos(angle), 0.6 * Math.sin(angle), 0.8 * Math.sin(angle)];
    const ahead = [-Math.sin(angle), 0.6 * Math.cos(angle), 0.8 * Math.cos(angle)];
    world.spawn(
      Star,
      Mass({ value: 1e6 }),
      Position({ x: 2 * along[0], y: 2 * along[1], z: 2 * along[2] }),
      Velocity({ x: 0.16 * ahead[0], y: 0.16 * ahead[1], z: 0.16 * ahead[2] }),
      Acceleration({ x: -0.02 * along[0], y: -0.02 * along[1], z: -0.02 * along[2] })
    );
  }
  measureGalaxy(world);
  const { rotation, halfMassRadius, starCount } = world.get(Measurements)!;
  assert.ok(Math.abs(rotation - 0.8) < 1e-9);
  assert.ok(Math.abs(halfMassRadius - 2) < 0.02);
  assert.equal(starCount, 8);
});

await test('rotation stays the same when the galaxy drifts', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.spawn(BlackHole, Position, Velocity);
  // The missing quarter of the ring makes an uncorrected drift visible.
  for (const [x, y] of [
    [1, 0],
    [0, 1],
    [0, -1],
  ]) {
    world.spawn(
      Star,
      Mass({ value: 1 }),
      Position({ x, y }),
      Velocity({ x: -y, y: x }),
      Acceleration({ x: -x, y: -y })
    );
  }
  measureGalaxy(world);
  assert.equal(world.get(Measurements)!.rotation, 1);
  world.query(Velocity).each((velocity) => {
    velocity.y += 2;
    velocity.z -= 1;
  });
  world.set(Time, { elapsed: 1 });
  measureGalaxy(world);
  assert.equal(world.get(Measurements)!.rotation, 1);
});

await test('the galaxy is measured again only once it has aged half a megayear', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const star = world.spawn(Star, Mass({ value: 1e6 }), Position, Velocity);
  measureGalaxy(world);
  star.set(Mass, { value: 3e6 });
  world.set(Time, { elapsed: 0.4 });
  measureGalaxy(world);
  assert.equal(world.get(Measurements)!.stellarMass, 1e6);
  world.set(Time, { elapsed: 0.5 });
  measureGalaxy(world);
  assert.equal(world.get(Measurements)!.stellarMass, 3e6);
});
