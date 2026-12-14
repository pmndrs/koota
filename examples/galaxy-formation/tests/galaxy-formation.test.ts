import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Entity, getEntityId, R } from 'koota';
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
import { snapshot } from '../src/frontends/webgpu/snapshot';
import { Flash, Sprite } from '../src/frontends/webgpu/traits';
import { updateGas } from '../src/gas/systems';
import { Gas } from '../src/gas/traits';
import { gasTree } from '../src/gas/tree/build';
import { findAround, findNear, gasSearch, gasSources } from '../src/gas/tree/search';
import { gravityActions } from '../src/gravity/actions';
import { updateGravity } from '../src/gravity/systems';
import { Drift } from '../src/gravity/traits';
import { gravityTree } from '../src/gravity/tree/build';
import { potentialAt } from '../src/gravity/tree/search';
import { formStars } from '../src/stars/systems';
import { Star } from '../src/stars/traits';
import { LONGEST_STEP, ticksFor } from '../src/time/steps';
import { Clock } from '../src/time/traits';
import { withTree } from '../src/tree/view';
import { createNodePool } from '../src/workers/node';
import { Workers } from '../src/workers/traits';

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

await test('all gas clocks can be active while another body sleeps', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const time = timeActions(world);
  const gas = world.query(Gas, Clock);
  const particle = world.spawn(Clock({ end: 1 }), Gas);
  world.spawn(Clock({ end: 2 }), DarkMatter);

  world.set(Time, { now: 1 });
  assert.equal(time.allActive(gas), true);
  assert.equal(time.allActive(), false);

  particle.set(Clock, { end: 2 });
  assert.equal(time.allActive(gas), false);
  world.set(Time, { now: 2 });
  assert.equal(time.allActive(), true);
});

await test('workers match serial forces and clocks across full and partial steps', (t) => {
  const pool = createNodePool(2);
  t.after(() => pool.close());

  function galaxy(parallel: boolean) {
    const world = createWorld();
    t.after(() => world.destroy());
    if (parallel) world.add(Workers(pool));
    const bodies = Array.from({ length: 1536 }, (_, i) =>
      world.spawn(
        Position({ x: i % 16, y: (i >> 4) % 12, z: Math.floor(i / 192) }),
        Velocity({ x: Math.sin(i), y: Math.cos(i) }),
        Mass({ value: 1 + (i % 3) }),
        Gas({ smoothing: 3, energy: 1 + (i % 5) }),
        Acceleration,
        Clock
      )
    );
    updateGravity(world);
    updateGas(world);

    // Move one body to another table and leave a third of the gas asleep on the refit.
    bodies[0].remove(Gas);
    bodies[0].add(Star);
    world.set(Time, { now: 1 });
    for (const [i, body] of bodies.entries()) {
      body.set(Clock, { end: i % 3 ? 1 : ticksFor(0, LONGEST_STEP), limit: Infinity });
    }
    updateGravity(world);
    updateGas(world);
    return bodies.map((body) => [body.get(Acceleration), body.get(Gas), body.get(Clock)]);
  }

  assert.deepEqual(galaxy(true), galaxy(false));
});

await test('refreshing gravity gives the potential across tables without applying forces', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  let expected = 0;
  let i = 0;
  for (const count of [400, 8000]) {
    for (; i < count; i++) {
      const x = i % 20;
      const y = Math.floor(i / 20) % 20;
      const z = Math.floor(i / 400);
      const mass = 1 + (i % 3);
      const body = world.spawn(Position({ x, y, z }), Mass({ value: mass }), Acceleration, Clock);
      if (i % 2 === 0) body.add(Star);
      expected -= mass / Math.sqrt(x * x + y * y + z * z + 1);
    }
    // A zero opening angle visits every mass, with one unit of softening.
    let potential = 0;
    gravityActions(world).refreshTree(false, (view) => {
      potential = potentialAt(view, 0, 0, 0, 0, 1);
    });
    assert.ok(Math.abs(potential - expected) < 1e-10);
    assert.deepEqual(world.queryFirst(Acceleration)!.get(Acceleration), { x: 0, y: 0, z: 0 });
  }
});

await test('gravity drift is the mass-weighted mean acceleration', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.spawn(Position, Mass({ value: 3 }), Acceleration({ x: 2 }), Clock);
  world.spawn(Position, Mass({ value: 1 }), Acceleration({ x: -2, y: 4 }), Clock, Star);

  gravityActions(world).measureDrift();
  assert.deepEqual(world.get(Drift), { x: 1, y: 1, z: 0 });
});

await test('the trees grow for coincident bodies and forget them when the galaxy empties', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const gas = gasTree(world);
  const gravity = gravityTree(world);

  // Coincident bodies keep splitting until the depth limit, beyond the initial pool size.
  for (const count of [33, 0, 2]) {
    for (let i = 0; i < count; i++) {
      world.spawn(Position, Velocity, Mass({ value: 1 }), Gas, Acceleration, Clock({ end: 1 }));
    }
    updateGravity(world);
    updateGas(world);

    let neighbors = 0;
    findAround(gas, 0, 0, 0, 33, 1, () => neighbors++);
    assert.equal(neighbors, count);
    let potential = 0;
    withTree(gravity, (view) => {
      potential = potentialAt(view, 0, 0, 0, 0, 1);
    });
    assert.equal(Math.abs(potential), count);
    world.query(Gas).destroyAll();
  }
});

await test('gravity follows active bodies across tables when one becomes a star', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const spawn = (x: number, end: number) =>
    world.spawn(Position({ x }), Mass({ value: 1 }), Acceleration, Clock({ end }));
  const left = spawn(-10, 1);
  const right = spawn(10, 1);
  const sleeping = Array.from({ length: 9 }, (_, i) => spawn(i - 4, 2));
  updateGravity(world);

  left.add(Star);
  world.set(Time, { now: 1 });
  updateGravity(world);

  assert.ok(left.get(Acceleration)!.x > 0);
  assert.ok(right.get(Acceleration)!.x < 0);
  for (const body of sleeping) assert.equal(body.get(Acceleration)!.x, 0);
});

await test('a gas search follows the remaining particles when one becomes a star', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const spawn = (x: number) =>
    world.spawn(Gas, Position({ x }), Velocity, Mass, Acceleration, Clock({ end: 1 }));
  const first = spawn(0);
  spawn(10);
  const last = spawn(20);
  updateGas(world);

  first.remove(Gas);
  first.add(Star);
  last.set(Position, { x: 1 });
  updateGas(world);

  const tree = gasTree(world);
  let neighbor: Entity | undefined;
  withTree(tree, (view) => {
    const search = gasSearch(gasSources(view));
    assert.equal(findNear(search, 0, 0, 0, 2), 1);
    neighbor = view.order.entity[search.found.indices[0]];
    assert.equal(findNear(search, 20, 0, 0, 2), 0);
  });
  assert.equal(neighbor, last);
});

await test('a new particle replaces a removed neighbor during a partial step', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const spawn = (x: number) =>
    world.spawn(Gas, Position({ x }), Velocity, Mass, Acceleration, Clock({ end: 1 }));
  const removed = spawn(1);
  const remaining = spawn(10);
  updateGas(world);

  removed.destroy();
  const replacement = spawn(2);
  replacement.add(Sprite);
  updateGas(world);

  const neighbors: Entity[] = [];
  findAround(gasTree(world), 0, 0, 0, 2, 12, (entity) => neighbors.push(entity));
  assert.deepEqual(new Set(neighbors), new Set([remaining, replacement]));
});

await test('gas feels pressure from a sleeping neighbor whose kernel reaches it and wakes it', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const spawn = (x: number, smoothing: number, end: number) =>
    world.spawn(
      Gas({ smoothing, energy: 1, density: 1, pressure: 1 }),
      Position({ x }),
      Velocity,
      Mass({ value: 1 }),
      Acceleration,
      Clock({ end })
    );
  const later = ticksFor(0, LONGEST_STEP);
  const active = spawn(-0.5, 0.02, 0);
  const neighbor = spawn(0.5, 2, later);
  neighbor.add(Sprite);
  // Spread the particles across leaves on either side of the pair.
  for (let i = 2; i <= 32; i++) {
    spawn(-i, 0.1, later);
    spawn(i, 0.1, later);
  }

  updateGas(world);

  assert.ok(active.get(Gas)!.smoothing < 1);
  assert.ok(active.get(Acceleration)!.x < 0);
  assert.ok(neighbor.get(Clock)!.end < later);
  assert.equal(neighbor.get(Acceleration)!.x, 0);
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

await test('a frame keeps its sprite data and sends each flash once', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const star = world.spawn(Star, Position({ x: 3 }), Velocity, Mass({ value: 42 }));
  world.spawn(DarkMatter, Position);
  world.spawn(Flash({ life: 1 }));
  spriteActions(world).attach();

  const data = new Float32Array(32);
  const frame = snapshot(world, false, data);
  star.set(Position, { x: 9 });
  const sent = structuredClone({ frame, data }, { transfer: [data.buffer] });
  assert.equal(sent.frame.stellarMass, 42);
  assert.equal(sent.frame.darkMatter, 0);
  assert.equal(sent.frame.bursts.length, 1);
  assert.equal(sent.frame.uploads.find((upload) => upload.column === 'position')!.values[0], 3);

  const next = snapshot(world, true, sent.data);
  assert.equal(next.darkMatter, 1);
  assert.equal(next.bursts.length, 0);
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
