import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getEntityId, R } from 'koota';
import {
  cosmosActions,
  createWorld,
  DARK_MATTER_COUNT,
  GAS_COUNT,
  runSchedule,
  Time,
  timeActions,
} from '../src';
import { feedBlackHoles } from '../src/black-holes/systems';
import { BlackHole } from '../src/black-holes/traits';
import { Acceleration, Mass, Position, Velocity } from '../src/bodies/traits';
import { BARYON_FRACTION, HALO_MASS } from '../src/cosmos/config';
import { DarkMatter } from '../src/dark-matter/traits';
import { spriteActions } from '../src/frontends/webgpu/actions';
import { Sprite } from '../src/frontends/webgpu/traits';
import { updateGas } from '../src/gas/systems';
import { Gas } from '../src/gas/traits';
import { formStars } from '../src/stars/systems';
import { Star } from '../src/stars/traits';
import { LONGEST_STEP } from '../src/time/steps';
import { Clock } from '../src/time/traits';

await test('a synthetic clock can pause and resume a galaxy between adaptive steps', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const body = world.spawn(Position, Velocity({ x: 1 }), Mass({ value: 1 }), Acceleration, Clock);
  const { setSpeed } = timeActions(world);
  setSpeed(LONGEST_STEP);

  runSchedule(world, 500);
  assert.equal(world.get(Time)!.elapsed, 0);
  runSchedule(world, 1000);
  assert.equal(body.get(Position)!.x, LONGEST_STEP);

  setSpeed(0);
  runSchedule(world, 3000);
  setSpeed(LONGEST_STEP);
  // The last step covered a full second. The remaining half second is already paid for.
  runSchedule(world, 3500);
  assert.equal(body.get(Position)!.x, LONGEST_STEP);
  runSchedule(world, 5500);
  assert.equal(body.get(Position)!.x, 3 * LONGEST_STEP);
});

await test('a black hole can only swallow gas from its own galaxy', (t) => {
  const world = createWorld();
  const other = createWorld();
  t.after(() => {
    world.destroy();
    other.destroy();
  });
  const hole = world.spawn(BlackHole({ mass: 2 }), Position, Velocity, Mass({ value: 1 }));
  for (const galaxy of [world, other]) {
    galaxy.spawn(
      Gas({ smoothing: 1, energy: 1 }),
      Position({ x: 1 }),
      Velocity,
      Mass({ value: 1 }),
      Acceleration,
      Clock
    );
    updateGas(galaxy);
  }

  feedBlackHoles(world);

  assert.equal(hole.get(Mass)!.value, 2);
  assert.equal(world.query(Gas).length, 0);
  assert.equal(other.query(Gas).length, 1);
});

await test('the halo and gas start with their share of the mass and a sprite per body', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  cosmosActions(world).initialize();
  spriteActions(world).attach();

  for (const [kind, total, fraction] of [
    [DarkMatter, DARK_MATTER_COUNT, 1 - BARYON_FRACTION],
    [Gas, GAS_COUNT, BARYON_FRACTION],
  ] as const) {
    const bodies = world.query(kind, Position, Velocity, Mass, Acceleration, Clock, Sprite);
    assert.equal(bodies.length, total);
    const particleMass = (HALO_MASS * fraction) / total;
    bodies.select(R(Mass, Sprite)).eachTable((mass, sprite, { entities, count }) => {
      for (let row = 0; row < count; row++) {
        assert.equal(mass.value[row], particleMass);
        assert.equal(sprite.key[row], getEntityId(entities[row]));
      }
    });
  }
});

await test('only collapsing gas becomes stars and each cluster keeps its birth properties', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Time, { now: 1 });
  const dense = { density: 1e10, pressure: 1e6 };
  const first = world.spawn(Clock({ end: 1 }), Gas(dense), Mass({ value: 100 }), Position);
  const second = world.spawn(
    Clock({ end: 1 }),
    Gas({ ...dense, metals: 0.01 }),
    Mass({ value: 50 }),
    Position,
    Velocity,
    Sprite({ key: 42 })
  );
  const waiting = world.spawn(Clock({ end: 2 }), Gas(dense), Mass);
  const diffuse = world.spawn(Clock({ end: 1 }), Gas, Mass);
  spriteActions(world).attach();

  t.mock.method(Math, 'random', () => 0);
  formStars(world);

  assert.deepEqual(first.get(Star), { age: 0, birthMass: 100, metals: 0 });
  assert.deepEqual(second.get(Star), { age: 0, birthMass: 50, metals: 0.01 });
  assert.equal(first.get(Sprite)!.key, getEntityId(first));
  assert.equal(second.get(Sprite)!.key, 42);
  assert.deepEqual(new Set(world.query(Gas)), new Set([waiting, diffuse]));
  assert.equal(world.query(Star).length, 2);
});
