import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Entity, getEntityId, R, Self, trait } from 'koota';
import { vec4 } from 'math';
import {
  cosmosActions,
  createWorld,
  DARK_MATTER_COUNT,
  GAS_COUNT,
  Pace,
  runSchedule,
  Time,
  timeActions,
} from '../src';
import { SEED_MASS } from '../src/black-holes/config';
import { updateRadiation } from '../src/black-holes/radiation';
import { feedBlackHoles, heatAroundBlackHoles, sinkBlackHoles } from '../src/black-holes/systems';
import { BlackHole, Outbursts } from '../src/black-holes/traits';
import { bodyActions } from '../src/bodies/actions';
import { Acceleration, Mass, Position, Velocity } from '../src/bodies/traits';
import { equationOfState } from '../src/cooling/rates';
import { coolGas } from '../src/cooling/systems';
import { attachSprites, spriteActions } from '../src/frontends/webgpu/actions';
import { drawBlackHoles } from '../src/frontends/webgpu/black-holes';
import { createCamera, updateCamera } from '../src/frontends/webgpu/camera';
import { haloBlend } from '../src/frontends/webgpu/dark-matter';
import { FLOW_LENGTH, FLOW_SIZE } from '../src/frontends/webgpu/gas-flow';
import { createPlayback } from '../src/frontends/webgpu/playback';
import { nuclearDetail, nuclearSamples, type Renderer } from '../src/frontends/webgpu/renderer';
import { snapshot } from '../src/frontends/webgpu/snapshot';
import { adaptExposure } from '../src/frontends/webgpu/systems';
import { Flash, Marker, OrbitCamera, Sprite, WebGPURenderer } from '../src/frontends/webgpu/traits';
import { lightClouds } from '../src/frontends/webgpu/volume';
import { gasActions } from '../src/gas/actions';
import { NEIGHBOR_RATIO } from '../src/gas/config';
import { NEIGHBORS } from '../src/gas/kernel';
import { updateGas } from '../src/gas/systems';
import { Gas } from '../src/gas/traits';
import { gasTree } from '../src/gas/tree/build';
import { findNear, gasSearch, gasSources } from '../src/gas/tree/search';
import { gravityActions } from '../src/gravity/actions';
import { updateGravity } from '../src/gravity/systems';
import { Drift } from '../src/gravity/traits';
import { gravityTree } from '../src/gravity/tree/build';
import { potentialAt } from '../src/gravity/tree/search';
import { BARYON_FRACTION, HALO_MASS, VIRIAL_RADIUS } from '../src/halo/config';
import { densityAt } from '../src/halo/hernquist';
import { DarkMatter } from '../src/halo/traits';
import { createNodePool } from '../src/helpers/node';
import { measureGalaxy } from '../src/measurements/systems';
import { Measurements } from '../src/measurements/traits';
import { measureNuclei } from '../src/nucleus/systems';
import { NuclearMember } from '../src/nucleus/traits';
import { runSteps } from '../src/schedule';
import { ageStars, enrichGas, explodeSupernovae, formStars } from '../src/stars/systems';
import { Star } from '../src/stars/traits';
import { LONGEST_STEP, TICK, ticksFor } from '../src/time/steps';
import { advanceTime, assignSteps } from '../src/time/systems';
import { Active, Clock, Rung } from '../src/time/traits';
import { withTree } from '../src/tree/view';
import {
  ADIABATIC_INDEX,
  energyOf,
  G,
  hydrogenDensity,
  IONIZED_WEIGHT,
  NEUTRAL_WEIGHT,
} from '../src/units';
import { Workers } from '../src/workers/traits';

// A body partway through a step that began at tick zero and ends at the given tick
const stepTo = (end: number) => [Clock({ end }), Rung(Math.log2(end))] as const;

await test('dark matter blends from particles to density as the visible span doubles', () => {
  assert.deepEqual([24, 48, 96, 192, 384, 768].map(haloBlend), [0, 0, 1 / 3, 2 / 3, 1, 1]);
});

await test('the approach passes nearby stars and keeps magnifying the distant field', () => {
  const camera = createCamera();
  function project(distance: number, x: number, z: number) {
    camera.orbit = [distance, 0, Math.PI / 2];
    updateCamera(camera, 0, 1);
    const point = vec4.create();
    vec4.transformMat4(point, [x, 0, z, 1], camera.view);
    return vec4.transformMat4(point, point, camera.projection);
  }

  // A star one parsec ahead is still visible until the camera passes it.
  const nearby = project(0.2, 0.0001, 0.199);
  assert.ok(nearby[2] > 0 && nearby[2] < nearby[3]);
  assert.ok(project(0.198, 0.0001, 0.199)[3] < 0);

  // A distant star moves outward even when the remaining travel is tiny.
  const far = project(0.001, 0.1, -1);
  const close = project(1e-6, 0.1, -1);
  assert.ok(close[0] / close[3] > 1.2 * (far[0] / far[3]));
  assert.equal(project(1e-6, 0, 0)[0], 0);
});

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

await test('a slow step keeps its time credit and only requests more work when behind', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.spawn(...stepTo(ticksFor(0, LONGEST_STEP)));
  world.set(Pace, { seconds: 1, speed: LONGEST_STEP / 2 });
  const frame = () => {
    let budget = 1;
    return runSteps(world, [advanceTime, assignSteps], () => budget-- > 0);
  };

  assert.deepEqual(frame(), { stepped: true, behind: false });
  assert.deepEqual(frame(), { stepped: false, behind: false });
  assert.equal(world.get(Time)!.elapsed, LONGEST_STEP);

  timeActions(world).setSpeed(2 * LONGEST_STEP);
  assert.deepEqual(frame(), { stepped: true, behind: true });
  timeActions(world).setSpeed(0);
  assert.deepEqual(frame(), { stepped: false, behind: false });
  assert.equal(world.get(Time)!.elapsed, 2 * LONGEST_STEP);
});

await test('all gas clocks can be active while another body sleeps', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const time = timeActions(world);
  const gas = world.query(Gas, Clock);
  world.spawn(...stepTo(1), Gas);
  world.spawn(...stepTo(2), DarkMatter);

  advanceTime(world);
  assert.equal(time.allActive(gas), true);
  assert.equal(time.allActive(), false);

  assignSteps(world);
  assert.equal(time.allActive(gas), false);
  advanceTime(world);
  assert.equal(time.allActive(), true);
});

await test('a new gas body gets its first forces at the current tick', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.spawn(...stepTo(8));
  advanceTime(world);
  assignSteps(world);
  const body = world.spawn(Position, Velocity, Mass({ value: 1 }), Acceleration, Gas, Clock);

  advanceTime(world);
  updateGas(world);

  assert.ok(body.has(Active));
  assert.deepEqual(body.get(Clock), { start: 8, end: 8, limit: Infinity });
  assert.ok(body.get(Gas)!.density > 0);
  assert.equal(body.get(Gas)!.balsara, 0);
});

await test('shortening a step stays with its body when a rung hook moves the row', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const spawn = () => world.spawn(...stepTo(64), Velocity, Acceleration);
  const first = spawn();
  const other = spawn();
  const moved = trait().setStorage('table');
  world.onAdd(Rung, (body) => body.add(moved));

  bodyActions(world).shortenStep(first, 2 * TICK);

  assert.ok(first.has(moved));
  assert.equal(first.get(Clock)!.end, 2);
  assert.equal(other.get(Clock)!.end, 64);
  advanceTime(world);
  assert.equal(world.get(Time)!.now, 2);
  assert.ok(first.has(Active));
  assert.ok(!other.has(Active));
});

await test('workers match serial forces and clocks across full and partial steps', (t) => {
  const pool = createNodePool(2);
  t.after(() => pool.close());

  function galaxy(parallel: boolean) {
    const world = createWorld();
    t.after(() => world.destroy());
    if (parallel) world.add(Workers(pool));
    // A uniform cube puts enough independent branches on the workers to refit in parallel.
    const bodies = Array.from({ length: 16 ** 3 }, (_, i) =>
      world.spawn(
        Position({ x: i % 16, y: (i >> 4) % 16, z: i >> 8 }),
        Velocity({ x: Math.sin(i), y: Math.cos(i) }),
        Mass({ value: 1 + (i % 3) }),
        Gas({ smoothing: 3, energy: 1 + (i % 5) }),
        Acceleration,
        Clock
      )
    );
    advanceTime(world);
    updateGravity(world);
    updateGas(world);

    // Split the gas across tables and leave a third of it asleep on the refit.
    bodies[0].remove(Gas);
    bodies[0].add(Star);
    bodies[1].add(Sprite);
    bodies[1].set(Position, { x: 50 });
    bodies[2].set(Mass, { value: 100 });
    for (const [i, body] of bodies.entries()) {
      body.set(Clock, { limit: i % 3 ? TICK : LONGEST_STEP });
    }
    assignSteps(world);
    advanceTime(world);
    assert.equal(world.get(Time)!.now, 1);
    assert.equal(world.query(Active).length, 2730);
    const sleeping = bodies[3].get(Acceleration);
    const active = bodies[1].get(Acceleration);
    updateGravity(world);
    updateGas(world);
    assert.deepEqual(bodies[3].get(Acceleration), sleeping);
    assert.notDeepEqual(bodies[1].get(Acceleration), active);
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
  const gas = gasActions(world);
  const gravity = gravityTree(world);

  // Coincident bodies keep splitting until the depth limit, beyond the initial pool size.
  for (const count of [33, 0, 2]) {
    for (let i = 0; i < count; i++) {
      world.spawn(Position, Velocity, Mass({ value: 1 }), Gas, Acceleration, ...stepTo(1));
    }
    updateGravity(world);
    updateGas(world);

    let neighbors = 0;
    gas.forEachNeighbor({ x: 0, y: 0, z: 0 }, () => neighbors++);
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
    world.spawn(Position({ x }), Mass({ value: 1 }), Acceleration, ...stepTo(end));
  const left = spawn(-10, 1);
  const right = spawn(10, 1);
  const outside = world.spawn(Acceleration({ x: 1 }), ...stepTo(1));
  const sleeping = Array.from({ length: 9 }, (_, i) => spawn(i - 4, 2));
  updateGravity(world);

  left.add(Star);
  advanceTime(world);
  updateGravity(world);

  assert.ok(left.get(Acceleration)!.x > 0);
  assert.ok(right.get(Acceleration)!.x < 0);
  assert.equal(outside.get(Clock)!.limit, Infinity);
  for (const body of sleeping) assert.equal(body.get(Acceleration)!.x, 0);
});

await test('dense gas cools to its pressure floor only when its step ends', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const density = 1e9;
  const energy = energyOf(1e6, IONIZED_WEIGHT);
  const now = ticksFor(0, 1);
  const active = world.spawn(Gas({ density, energy }), ...stepTo(now));
  const sleeping = world.spawn(Gas({ density, energy }), ...stepTo(2 * now));
  advanceTime(world);
  coolGas(world);

  assert.equal(active.get(Gas)!.energy, equationOfState(hydrogenDensity(density)));
  assert.equal(sleeping.get(Gas)!.energy, energy);
});

await test('a gas search follows the remaining particles when one becomes a star', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const spawn = (x: number) =>
    world.spawn(Gas, Position({ x }), Velocity, Mass, Acceleration, ...stepTo(1));
  const first = spawn(0);
  spawn(10);
  const last = spawn(20);
  last.set(Gas, { smoothing: 3 });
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
    assert.equal(findNear(search, 3, 0, 0, 0.5, true), 1);
  });
  assert.equal(neighbor, last);
});

await test('a new particle replaces a removed neighbor during a partial step', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const spawn = (x: number) =>
    world.spawn(Gas, Position({ x }), Velocity, Mass, Acceleration, ...stepTo(1));
  const removed = spawn(1);
  const remaining = spawn(10);
  const gas = gasActions(world);
  gas.refreshTree();

  removed.destroy();
  const replacement = spawn(2);
  replacement.add(Sprite);
  gas.refreshTree();

  const neighbors: Entity[] = [];
  gas.forEachNeighbor({ x: 0, y: 0, z: 0 }, (entity) => neighbors.push(entity));
  assert.deepEqual(new Set(neighbors), new Set([remaining, replacement]));
});

await test('gas searches and ejecta reach beyond particles that have become stars', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const gas = gasActions(world);
  const center = { x: 0, y: 0, z: 0 };
  const spawn = (x: number) =>
    world.spawn(Position({ x }), Velocity, Mass({ value: 1 }), Gas, Acceleration, Clock);
  const inner = Array.from({ length: NEIGHBORS }, (_, i) => spawn(i / (3 * NEIGHBORS)));
  const outer = spawn(0.6);
  gas.refreshTree();
  inner[0].remove(Gas);
  inner[0].add(Star);

  const neighbors = gas.nearest(center);
  assert.equal(neighbors.length, NEIGHBORS);
  assert.equal(neighbors.at(-1)!.entity, outer);

  for (const body of inner.slice(1)) body.remove(Gas);
  gas.absorb((give) => assert.ok(give(center, center, 1, 0)));
  assert.equal(outer.get(Mass)!.value, 2);
  outer.remove(Gas);
  assert.deepEqual(gas.nearest(center), []);
});

await test('a search inside a gas visitor leaves the outer neighborhood intact', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const gas = gasActions(world);
  const cloud = (x: number) =>
    Array.from({ length: NEIGHBORS }, () =>
      world.spawn(Position({ x }), Velocity, Mass({ value: 1 }), Gas, Acceleration, Clock)
    );
  const left = cloud(-1);
  cloud(1);
  gas.refreshTree();
  const visited: Entity[] = [];
  gas.forEachNeighbor({ x: -1, y: 0, z: 0 }, (body) => {
    if (!visited.length) gas.nearest({ x: 1, y: 0, z: 0 });
    visited.push(body);
  });
  assert.deepEqual(new Set(visited), new Set(left));
});

await test('gas step limits propagate across active neighbors in either insertion order', (t) => {
  function steps(reverse: boolean) {
    const world = createWorld();
    t.after(() => world.destroy());
    const bodies = Array.from({ length: 25 }, (_, i) => {
      const x = reverse ? 24 - i : i;
      return world.spawn(
        Position({ x }),
        Velocity,
        Mass({ value: 1 }),
        Acceleration,
        Clock,
        Gas({ smoothing: 3, energy: x === 0 ? 1e4 : 1e-3 })
      );
    });
    advanceTime(world);
    updateGas(world);
    assignSteps(world);
    if (reverse) bodies.reverse();
    return bodies.map((body) => body.get(Clock)!.end);
  }
  const forward = steps(false);
  assert.deepEqual(steps(true), forward);
  for (let i = 1; i < forward.length; i++) {
    assert.ok(forward[i] <= NEIGHBOR_RATIO * forward[i - 1]);
  }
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
      ...(end ? stepTo(end) : [Clock])
    );
  const later = ticksFor(0, LONGEST_STEP);
  const active = spawn(-0.5, 0.02, 0);
  const neighbor = spawn(0.5, 2, later);
  neighbor.set(Acceleration, { y: 1 });
  neighbor.set(Velocity, { y: 12 });
  neighbor.set(Gas, { energyRate: 0.1 });
  neighbor.add(Sprite);
  // Spread the particles across leaves on either side of the pair.
  for (let i = 2; i <= 32; i++) {
    spawn(-i, 0.1, later);
    spawn(i, 0.1, later);
  }

  advanceTime(world);
  updateGas(world);

  assert.ok(active.get(Gas)!.smoothing < 1);
  assert.ok(active.get(Acceleration)!.x < 0);
  const cut = (later - neighbor.get(Clock)!.end) * TICK;
  assert.ok(cut > 0);
  assert.equal(neighbor.get(Velocity)!.y, 12 - cut / 2);
  assert.equal(neighbor.get(Gas)!.energy, 1 - (0.1 * cut) / 2);
  assert.equal(neighbor.get(Acceleration)!.x, 0);
});

await test('a short gas step reaches every sleeping neighbor in separate dense clouds', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const later = ticksFor(0, LONGEST_STEP);
  function cloud(x: number, count: number, energy: number) {
    const spawn = (offset: number, end: number) =>
      world.spawn(
        Gas({ smoothing: 2, energy }),
        Position({ x: x + offset }),
        Velocity,
        Mass({ value: 1 }),
        Acceleration,
        ...(end ? stepTo(end) : [Clock])
      );
    spawn(0, 0);
    return Array.from({ length: count }, (_, i) => spawn(1 + i / count, later));
  }
  const hot = cloud(10, 200, 1000);
  const cold = cloud(-10, 600, 1);
  advanceTime(world);
  updateGas(world);

  const hotEnd = hot[0].get(Clock)!.end;
  const coldEnd = cold[0].get(Clock)!.end;
  assert.ok(hotEnd < coldEnd && coldEnd < later);
  assert.ok(hot.every((body) => body.get(Clock)!.end === hotEnd));
  assert.ok(cold.every((body) => body.get(Clock)!.end === coldEnd));
});

function observeNucleus(world: ReturnType<typeof createWorld>) {
  const camera = createCamera();
  camera.orbit[0] = 1e-10;
  const renderer = {
    cssHeight: 500,
    elapsed: 0,
    lenses: [],
  } as unknown as Renderer;
  world.add(WebGPURenderer(renderer), OrbitCamera(camera));
  return renderer;
}

await test('sinking uses the masses gravity saw before enrichment', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = world.spawn(
    BlackHole({ mass: 1 }),
    Position,
    Velocity,
    Mass({ value: 1 }),
    Acceleration,
    Clock
  );
  const near = world.spawn(
    Gas,
    Position({ x: 1 }),
    Velocity,
    Mass({ value: 1 }),
    Acceleration,
    Clock
  );
  world.spawn(Gas, Position({ x: 2 }), Velocity, Mass({ value: 10 }), Acceleration, Clock);
  gasActions(world).refreshTree();
  gravityActions(world).refreshTree();

  near.set(Mass, { value: 3.1 });
  sinkBlackHoles(world);

  assert.equal(hole.get(Position)!.x, 1);
});

await test('a growing black hole has a larger shadow and longer disk orbits', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const renderer = observeNucleus(world);
  const hole = world.spawn(BlackHole({ mass: SEED_MASS, eddingtonRatio: 0.1 }), Marker);
  world.set(Pace, { speed: 1, seconds: 0.1 });
  updateRadiation(world);
  drawBlackHoles(world);
  const { lens } = renderer;
  const { mass, orbits } = lens;
  assert.ok(mass > 0 && orbits > 0);

  hole.set(BlackHole, { mass: 2 * SEED_MASS });
  updateRadiation(world);
  drawBlackHoles(world);
  assert.equal(lens.mass, 2 * mass);
  assert.equal(lens.orbits, orbits + orbits / 2);

  world.set(Pace, { speed: 0 });
  drawBlackHoles(world);
  assert.equal(lens.orbits, orbits + orbits / 2);
});

await test('nuclear dust follows the displayed inflow and signed circulation', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const renderer = observeNucleus(world);
  const hole = world.spawn(BlackHole({ mass: SEED_MASS }), Marker);
  updateRadiation(world);
  drawBlackHoles(world);
  const { lens } = renderer;
  hole.set(BlackHole, { inflowPhase: 0.4, inflowRotation: 0.1 });
  world.set(Time, { elapsed: 4 });
  renderer.elapsed = 2;
  drawBlackHoles(world);
  assert.equal(lens.phase, 0.2);
  assert.equal(lens.rotation, 0.05);
  drawBlackHoles(world);
  assert.equal(lens.phase, 0.2);

  hole.set(BlackHole, { inflowRotation: -0.05 });
  renderer.elapsed = 4;
  drawBlackHoles(world);
  assert.equal(lens.phase, 0.4);
  assert.equal(lens.rotation, -0.05);
});

await test('a young nucleus lights dust much farther out than its hot disk', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = world.spawn(BlackHole({ mass: 190000, accretionRate: 265, eddingtonRatio: 0.063 }));
  updateRadiation(world);

  // At 6.3% of Eddington the disk cools to 2500 K around 19 AU and dust survives near 0.016 pc.
  const { diskRadius, dustRadius, luminosity } = hole.get(BlackHole)!;
  assert.ok(diskRadius > 9e-8 && diskRadius < 1e-7);
  assert.ok(dustRadius > 1.5e-5 && dustRadius < 1.7e-5);

  hole.set(BlackHole, { accretionRate: 4 * 265, eddingtonRatio: 4 * 0.063 });
  updateRadiation(world);
  const brighter = hole.get(BlackHole)!;
  assert.equal(brighter.luminosity, 4 * luminosity);
  assert.ok(Math.abs(brighter.diskRadius / diskRadius - Math.cbrt(4)) < 1e-6);
  assert.ok(Math.abs(brighter.dustRadius / dustRadius - 2) < 1e-6);
});

await test('a starved black hole swells its disk, which lies across its spin', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = world.spawn(BlackHole({ mass: SEED_MASS, eddingtonRatio: 0.1, spin: [3, 4, 0] }));
  updateRadiation(world);
  const disk = hole.get(BlackHole)!;
  assert.ok(disk.thinFraction > 0.99);
  assert.deepEqual([...disk.diskAxis], [0.6, 0.8, 0]);

  hole.set(BlackHole, { eddingtonRatio: 0.001 });
  updateRadiation(world);
  assert.ok(hole.get(BlackHole)!.thinFraction < 0.01);
});

await test('nuclear light only resolves inside the central kiloparsec', () => {
  assert.equal(nuclearDetail(1.53), 0);
  assert.equal(nuclearDetail(1), 0);
  assert.equal(nuclearDetail(0.5), 0.5);
  assert.equal(nuclearDetail(0.25), 1);
  assert.equal(nuclearDetail(0.01), 1);
});

await test('the nuclear disk resolves more stars around 120 pc without enlarging the cluster', () => {
  const disk = (distance: number) => nuclearSamples(256, distance);
  const distant = disk(0.25);
  assert.equal(disk(0.16), distant);
  assert.equal(disk(0.12), distant * 1.25);
  assert.equal(disk(0.08), distant * 1.5);
  assert.equal(disk(0.04), disk(0.08));
  assert.equal(nuclearSamples(0, 0.08), 0);
});

await test('nuclear mass follows living stars, independent of light, age and the rest of the galaxy', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = world.spawn(
    BlackHole({ mass: 1e7 }),
    Position,
    Velocity({ z: 0.01 }),
    Mass({ value: 1e7 })
  );
  world.set(Measurements, { stellarMass: 1e11 });
  measureNuclei(world);
  assert.equal(hole.get(BlackHole)!.nuclearMass, 0);
  const star = world.spawn(
    Star({ birthMass: 100 }),
    Position({ x: 0.125 }),
    Velocity({ z: 0.013 }),
    Mass({ value: 100 })
  );
  const far = world.spawn(Star, Position({ x: 5 }), Velocity, Mass({ value: 300 }));
  measureNuclei(world);
  assert.equal(hole.get(BlackHole)!.nuclearMass, 100);
  assert.ok(!far.has(NuclearMember));
  assert.equal(hole.get(Mass)!.value, 1e7);
  assert.equal(star.get(Position)!.x, 0.125);
  assert.equal(star.get(Velocity)!.z, 0.013);
  star.set(Star, { age: 40 });
  star.set(Mass, { value: 75 });
  measureNuclei(world);
  assert.equal(hole.get(BlackHole)!.nuclearMass, 75);

  spriteActions(world).attach();
  const frame = snapshot(world, false, new Float32Array(26));
  assert.equal(frame.holes[0].hole.nuclearMass, 75);
  assert.deepEqual(Array.from(frame.stellarState), [75, 300, 1, 0]);
  assert.deepEqual(
    Array.from(frame.uploads.find((u) => u.column === 'position')!.values),
    [0.125, 0, 0, 5, 0, 0]
  );

  star.set(Velocity, { z: 1 });
  measureNuclei(world);
  assert.equal(hole.get(BlackHole)!.nuclearMass, 0);
  assert.ok(!star.has(NuclearMember));
  assert.equal(star.get(Mass)!.value, 75);
});

await test('nearby stars stay resolved while their nuclear light follows capture and release', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = world.spawn(BlackHole, Position, Velocity, Mass({ value: 1e7 }));
  const star = world.spawn(Star({ age: 80 }), Position({ x: 0.05 }), Velocity, Mass({ value: 100 }));
  world.spawn(Star({ age: 80 }), Position({ x: 2 }), Velocity, Mass({ value: 300 }));
  spriteActions(world).attach();
  const playback = createPlayback();
  const data = new Float32Array(24);
  function move(speed: number) {
    star.set(Velocity, { z: speed });
    measureNuclei(world);
    playback.receive(snapshot(world, false, data));
    data.fill(0);
    return hole.get(BlackHole)!.nuclearMass;
  }
  let light: number[] = [];
  function draw(seconds: number, speed = 1) {
    playback.advance(seconds, speed, ({ column, values }) => {
      if (column === 'state') light = Array.from(values);
    });
    const row = light.indexOf(100);
    assert.equal(light[2 + light.indexOf(300)], 0);
    assert.equal(light[4 + row], 1);
    assert.deepEqual(light.slice(6), [row]);
    return light[2 + row];
  }

  assert.equal(move(1), 0);
  assert.equal(draw(0), 0);
  assert.equal(move(0), 100);
  const partial = draw(0.5);
  assert.ok(partial > 0 && partial < 1);
  assert.equal(draw(1, 0), partial);
  assert.equal(move(1), 0);
  assert.equal(draw(0), partial);
  const releasing = draw(0.25);
  assert.ok(releasing > 0 && releasing < partial);
  assert.equal(move(0), 100);
  assert.equal(draw(0), releasing);
  assert.equal(draw(1), 1);
  assert.equal(move(1), 0);
  assert.equal(draw(0.5), partial);
  assert.equal(draw(0.5), 0);
});

await test('a paused pan resolves stars around the new focus without requiring capture', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.spawn(Star({ age: 40 }), Position({ x: 1 }), Velocity, Mass({ value: 100 }));
  spriteActions(world).attach();
  const playback = createPlayback();
  playback.receive(snapshot(world, false, new Float32Array(12)));
  let light: number[] = [];
  function look(x: number) {
    playback.advance(
      0,
      0,
      ({ column, values }) => {
        if (column === 'state') light = Array.from(values);
      },
      undefined,
      [x, 0, 0]
    );
    const [mass, bound, detail, ...nearby] = light;
    assert.equal(mass, 100);
    assert.equal(bound, 0);
    assert.deepEqual(nearby, detail > 0 ? [0] : []);
    return detail;
  }
  assert.equal(look(0), 0);
  const approaching = look(0.55);
  assert.ok(approaching > 0 && approaching < 1);
  assert.equal(look(1), 1);
  assert.equal(look(0), 0);
});

await test('inflow counts both opposing streams relative to a moving black hole', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = world.spawn(BlackHole({ mass: 1 }), Position, Velocity({ x: 3 }), Mass({ value: 2 }));
  const stream = (x: number, vx: number) =>
    world.spawn(
      Gas({ smoothing: 1, energy: 0.00036 }),
      Position({ x }),
      Velocity({ x: vx, z: -x }),
      Mass({ value: 2 }),
      Acceleration,
      Clock
    );
  const left = stream(-1, 5);
  const right = stream(1, 1);
  stream(0.25, 1); // Inside the shell
  gasActions(world).refreshTree();
  world.set(Time, { delta: 0.5 });
  feedBlackHoles(world);

  const feeding = hole.get(BlackHole)!;
  assert.equal(feeding.inflowSpeed, 2);
  assert.equal(feeding.inflowRate, 8 / (0.5 * feeding.inflowRadius));
  assert.deepEqual([...feeding.inflowPattern], [0, 0, -1, 0]);
  assert.ok(feeding.gasRotation[1] > 0);
  assert.equal(feeding.inflowPhase, 1 / feeding.inflowRadius);
  assert.ok(feeding.inflowRotation > 0);

  left.set(Velocity, { x: 3 }); // Orbiting
  right.set(Velocity, { x: 4 }); // Moving away
  feedBlackHoles(world);

  const quiet = hole.get(BlackHole)!;
  assert.equal(quiet.inflowRate, 0);
  assert.equal(quiet.inflowSpeed, 0);
  assert.deepEqual([...quiet.inflowPattern], [0, 0, 0, 0]);
});

await test('a black hole spins the way the gas it swallows turns', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = world.spawn(BlackHole({ mass: 1e6 }), Position, Velocity, Mass({ value: 1e9 }));
  const orbit = (x: number, z: number) =>
    world.spawn(
      Gas({ smoothing: 1, energy: 1 / (ADIABATIC_INDEX * (ADIABATIC_INDEX - 1)) }),
      Position({ x }),
      Velocity({ z }),
      Mass({ value: 1e9 }),
      Acceleration,
      Clock
    );
  const gas = [orbit(-1, 0.5), orbit(1, -0.5)];
  orbit(4, 0); // Widens the kernel
  gasActions(world).refreshTree();
  world.set(Time, { delta: 1 });

  feedBlackHoles(world);

  // Both orbit about +y, and the black hole keeps all it swallowed along that axis
  const { spin, mass, bondiRadius } = hole.get(BlackHole)!;
  assert.ok(spin[1] > 0);
  assert.ok(Math.abs(spin[1] / (mass - 1e6) - 1) < 1e-6);
  assert.equal(spin[0], 0);
  assert.equal(spin[2], 0);
  assert.equal(bondiRadius, G * mass);

  // Gas turning the other way spins it back down
  gas[0].set(Velocity, { z: -0.5 });
  gas[1].set(Velocity, { z: 0.5 });
  feedBlackHoles(world);
  assert.ok(hole.get(BlackHole)!.spin[1] < spin[1]);
});

await test('a black hole can only swallow gas from its own galaxy', (t) => {
  const world = createWorld();
  const other = createWorld();
  t.after(() => {
    world.destroy();
    other.destroy();
  });
  const hole = world.spawn(BlackHole({ mass: 2 }), Position, Velocity({ x: 2 }), Mass({ value: 1 }));
  for (const galaxy of [world, other]) {
    galaxy.spawn(
      Gas({ smoothing: 1, energy: 1 }),
      Position({ x: 1 }),
      Velocity({ x: 4 }),
      Mass({ value: 1 }),
      Acceleration,
      Clock
    );
    updateGas(galaxy);
  }

  feedBlackHoles(world);

  assert.equal(hole.get(Mass)!.value, 2);
  assert.equal(hole.get(Velocity)!.x, 3);
  assert.equal(world.query(Gas).length, 0);
  assert.equal(other.query(Gas).length, 1);
});

await test('black hole feedback heats the gas left after feeding', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = world.spawn(
    BlackHole({ mass: 2, reservoir: 1e6 }),
    Position,
    Velocity,
    Mass({ value: 1 })
  );
  const spawn = (x: number) =>
    world.spawn(
      Gas({ smoothing: 1 }),
      Position({ x }),
      Velocity,
      Mass({ value: 1 }),
      Acceleration,
      Clock
    );
  const near = spawn(1);
  const far = spawn(2);
  gasActions(world).refreshTree();

  feedBlackHoles(world);
  heatAroundBlackHoles(world);

  assert.equal(near.isAlive(), false);
  assert.ok(far.get(Gas)!.energy > 0);
  assert.ok(hole.get(BlackHole)!.reservoir < 1e6);
  assert.equal(world.get(Outbursts)!.length, 1);
});

await test('the halo and gas start with their share of the mass and a sprite per body', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  cosmosActions(world).initialize();
  spriteActions(world).attach();

  // The halo is least dense at its edge, so this bounds the volume of every initial kernel.
  const edgeDensity = BARYON_FRACTION * densityAt(VIRIAL_RADIUS);
  world.query(R(Gas, Mass)).each((gas, mass) => {
    const volume = (4 * Math.PI * gas.smoothing ** 3) / 3;
    assert.ok(volume > 0 && volume * edgeDensity <= NEIGHBORS * mass.value);
  });

  for (const [kind, total, fraction] of [
    [DarkMatter, DARK_MATTER_COUNT, 1 - BARYON_FRACTION],
    [Gas, GAS_COUNT, BARYON_FRACTION],
  ] as const) {
    const bodies = world.query(kind, Position, Velocity, Mass, Acceleration, Clock, Sprite);
    assert.equal(bodies.length, total);
    const particleMass = (HALO_MASS * fraction) / total;
    bodies.select(R(Mass, Sprite), Self).each((mass, sprite, entity) => {
      assert.equal(mass.value, particleMass);
      assert.equal(sprite.key, getEntityId(entity));
    });
  }
});

await test('resizing the halo and gas keeps individual masses and existing stars intact', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { setParticleCounts } = cosmosActions(world);
  setParticleCounts({ gas: 100, darkMatter: 80 });
  const forming = world.queryFirst(Gas)!;
  const birthMass = forming.get(Mass)!.value;
  forming.add(Star({ birthMass }));
  forming.remove(Gas);
  const hole = world.spawn(BlackHole, Mass({ value: 1e6 }));

  setParticleCounts({ darkMatter: 160 });
  assert.equal(world.query(Gas).length, 99);
  assert.equal(world.query(DarkMatter).length, 160);
  setParticleCounts({ gas: 50 });
  assert.equal(world.query(Gas).length, 50);
  assert.equal(world.query(DarkMatter).length, 160);
  setParticleCounts({ gas: 140, darkMatter: 0 });
  assert.equal(world.query(DarkMatter).length, 0);
  assert.equal(world.query(Gas).length, 140);
  world.query(Gas, R(Mass)).each((_gas, mass) => {
    assert.equal(mass.value, (HALO_MASS * BARYON_FRACTION) / GAS_COUNT);
  });
  assert.equal(forming.get(Mass)!.value, birthMass);
  assert.equal(hole.get(Mass)!.value, 1e6);
});

await test('a paused view drops and restores particles without waiting for a step or fade', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const { setParticleCounts } = cosmosActions(world);
  const playback = createPlayback();
  const data = new Float32Array(512);
  const cloud = world.spawn(
    Gas({ metals: 0.01, smoothing: 1, density: 1e7 }),
    Mass({ value: 4e6 }),
    Position,
    Velocity,
    Acceleration,
    Clock
  );
  spriteActions(world).attach();
  function show(gas: number, darkMatter: number) {
    setParticleCounts({ gas, darkMatter });
    attachSprites(world);
    measureGalaxy(world, true);
    const frame = snapshot(world, true, data, undefined, true);
    assert.equal(frame.measurements.gasCount, gas);
    assert.equal(frame.measurements.darkMatterCount, darkMatter);
    assert.equal(playback.receive(frame), gas);
    const visible = { gas: 0, darkMatter: 0, stars: 0 };
    playback.advance(1, 0, ({ layer, column, values }) => {
      if (column === 'key') visible[layer] = values.length;
    });
    assert.deepEqual(visible, { gas, darkMatter, stars: 0 });
    assert.equal(frame.time.elapsed, 0);
  }
  show(1, 10);
  show(0, 0);
  assert.equal(cloud.isAlive(), false);
  show(1, 20);
  assert.equal(world.queryFirst(Gas)!.get(Gas)!.metals, 0.01);
  assert.equal(world.get(Measurements)!.gasMass, 4e6);
  show(20, 5);
  runSchedule(world);
  runSchedule(world);
  assert.ok(world.get(Time)!.elapsed > 0);
  world.query(R(Position, Velocity)).each((p, v) => {
    assert.ok(Number.isFinite(p.x + p.y + p.z + v.x + v.y + v.z));
  });
});

await test('a lone gas particle keeps a finite visible size after the others leave', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.spawn(BlackHole);
  const { setParticleCounts } = cosmosActions(world);
  setParticleCounts({ gas: 100 });
  runSchedule(world);
  setParticleCounts({ gas: 1 });
  const cloud = world.queryFirst(Gas)!;
  const radius = cloud.get(Gas)!.smoothing;
  for (let i = 0; i < 5; i++) runSchedule(world);
  assert.equal(cloud.get(Gas)!.smoothing, radius);
  assert.ok(cloud.get(Gas)!.density > 0);
});

await test('a frame keeps its sprite data and sends each flash once', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const star = world.spawn(Star, Position({ x: 3 }), Velocity, Mass({ value: 42 }));
  world.spawn(DarkMatter, Position);
  world.spawn(Flash({ life: 1 }));
  spriteActions(world).attach();

  measureGalaxy(world);
  const data = new Float32Array(32);
  const frame = snapshot(world, false, data);
  star.set(Position, { x: 9 });
  const sent = structuredClone({ frame, data }, { transfer: [data.buffer] });
  assert.equal(sent.frame.measurements.stellarMass, 42);
  assert.equal(sent.frame.darkMatter, 0);
  assert.equal(sent.frame.bursts.length, 1);
  assert.equal(sent.frame.uploads.find((upload) => upload.column === 'position')!.values[0], 3);

  const next = snapshot(world, true, sent.data);
  assert.equal(next.darkMatter, 1);
  assert.equal(next.bursts.length, 0);
});

await test('the halo map receives the mass at each displayed dark matter position', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const first = world.spawn(DarkMatter, Position({ x: 1 }), Mass({ value: 23 }));
  const second = world.spawn(DarkMatter, Position({ x: 2 }), Mass({ value: 41 }), Velocity);
  spriteActions(world).attach();
  const data = new Float32Array(10);
  function halo() {
    const { uploads, darkMatter } = snapshot(world, true, data);
    const positions = uploads.find((c) => c.column === 'position')!.values;
    const masses = uploads.find((c) => c.column === 'state')!.values;
    return Array.from({ length: darkMatter }, (_, i) => [positions[3 * i], masses[i]]).sort(
      (a, b) => a[0] - b[0]
    );
  }
  assert.deepEqual(halo(), [
    [1, 23],
    [2, 41],
  ]);
  first.destroy();
  second.set(Mass, { value: 57 });
  assert.deepEqual(halo(), [[2, 57]]);
  assert.equal(snapshot(world, false, data).uploads.length, 0);
});

await test('the camera target follows the galaxy through jumps of the black hole particle', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = world.spawn(BlackHole, Position({ z: -0.1 }));
  for (let i = 0; i < 32; i++) {
    const x = (i - 15.5) / 32;
    world.spawn(Star({ age: 50 }), Position({ x, z: -0.1 }), Velocity, Mass({ value: 1e6 }));
    world.spawn(
      Gas({ smoothing: 0.5, density: 1e8, energy: energyOf(8000, NEUTRAL_WEIGHT) }),
      Position({ x, z: 0.1 }),
      Velocity,
      Mass({ value: 1e6 })
    );
  }
  world.spawn(DarkMatter, Position({ z: 1 }));
  spriteActions(world).attach();
  const data = new Float32Array(32 * (13 + 16) + 5);
  const focus = (dark = false) => snapshot(world, dark, data).holes[0].position.z;

  // A 200 pc sink jump along the line of sight should move the view by less than 5 pc.
  const start = focus();
  hole.set(Position, { z: 0.1 });
  const end = focus();
  assert.ok(Math.abs(end - start) < 0.005);
  assert.equal(hole.get(Position)!.z, 0.1);
  assert.equal(focus(true), end);

  world.query(Position).each((position) => {
    position.z += 0.5;
  });
  assert.ok(Math.abs(focus() - end - 0.5) < 1e-6);
});

await test('playback follows a particle through a table swap, pause and speed change', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const first = world.spawn(Star, Position({ x: -50 }), Velocity);
  const moving = world.spawn(Star, Position({ x: 10 }), Velocity);
  spriteActions(world).attach();
  const playback = createPlayback();
  const data = new Float32Array(32);
  let x = 0;
  let elapsed = 0;
  function draw(seconds: number, speed: number) {
    elapsed = playback.advance(seconds, speed, ({ column, values }) => {
      if (column === 'position') x = values[0];
    });
    return x;
  }

  playback.receive(snapshot(world, false, data));
  assert.equal(draw(0, 1), -50);
  first.destroy();
  moving.set(Position, { x: 12 });
  world.set(Time, { elapsed: 1 });
  world.set(Pace, { owed: -0.8 });
  playback.receive(snapshot(world, false, data));
  data.fill(0);
  assert.equal(draw(0.5, 1), 11);
  assert.equal(elapsed, 0.5);
  assert.equal(draw(1, 0), 11);
  assert.equal(elapsed, 0.5);
  assert.ok(draw(0.1, 2) > 11);
  assert.equal(draw(0.5, 2), 12);
  assert.equal(elapsed, 1);
  assert.equal(moving.get(Position)!.x, 12);
});

await test('a new snapshot continues from the displayed position without jumping ahead', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const body = world.spawn(DarkMatter, Position);
  spriteActions(world).attach();
  const playback = createPlayback();
  const data = new Float32Array(8);
  let shown = 0;
  function advance(seconds: number) {
    playback.advance(seconds, 1, ({ column, values }) => {
      if (column === 'position') shown = values[0];
    });
    return shown;
  }
  function send(x: number) {
    body.set(Position, { x });
    world.set(Time, { elapsed: x });
    playback.receive(snapshot(world, true, data));
  }

  send(0);
  send(1);
  const between = advance(1 / 60);
  assert.ok(between > 0 && between < 1);
  send(2);
  assert.equal(advance(0), between);
  assert.equal(advance(1), 2);
});

await test('exposure holds during collapse, drops for bright stars and recovers as they fade', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const renderer = { exposure: 1, brightness: 0.003, layers: { stars: { count: 0 } } } as Renderer;
  world.add(WebGPURenderer(renderer));
  world.set(Pace, { seconds: 60 });
  adaptExposure(world);
  const initial = renderer.exposure;
  renderer.brightness = 0.0008;
  adaptExposure(world);
  assert.equal(renderer.exposure, initial);

  renderer.layers.stars.count = 1;
  renderer.brightness = 0.003;
  adaptExposure(world);
  assert.ok(renderer.exposure < initial);

  renderer.brightness = 0.0008;
  adaptExposure(world);
  assert.ok(renderer.exposure > initial);
});

await test('cooling brings out cloud structure and reheating clears it', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hot = energyOf(1e6, IONIZED_WEIGHT);
  const body = world.spawn(
    Position,
    Velocity,
    Mass({ value: 1e6 }),
    Gas({ smoothing: 1, density: 1e7, energy: hot })
  );
  spriteActions(world).attach();
  const data = new Float32Array(16);
  const flow = new Float32Array(FLOW_LENGTH);
  const capture = () => snapshot(world, false, data, flow);

  assert.ok(!capture().flow.some(Boolean));
  body.set(Gas, { energy: energyOf(8000, NEUTRAL_WEIGHT) });
  assert.ok(capture().flow.some(Boolean));
  body.set(Gas, { energy: hot });
  const reheated = capture();
  assert.ok(!reheated.flow.some(Boolean));
  // The gas is sent as hot as it is, for the renderer to light
  const state = reheated.uploads.find(({ column }) => column === 'state');
  assert.equal(state?.values[1], Math.fround(hot));
});

await test('cloud highlights follow the displayed cluster and fade as it ages', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const cluster = world.spawn(Position({ z: -5 }), Velocity, Mass({ value: 1e6 }), Star({ age: 4 }));
  spriteActions(world).attach();
  const playback = createPlayback();
  const data = new Float32Array(16);
  const light = new Float16Array(FLOW_SIZE ** 3);
  function draw(seconds: number) {
    playback.advance(
      seconds,
      1,
      () => {},
      (_, positions, ages) => {
        assert.ok(positions && ages);
        lightClouds(positions, ages, light);
      }
    );
  }

  playback.receive(snapshot(world, false, data));
  draw(1);
  const start = light.slice();
  assert.ok(start.some(Boolean));
  cluster.set(Position, { z: 5 });
  world.set(Time, { elapsed: 1 });
  playback.receive(snapshot(world, false, data));
  draw(0.1);
  const halfway = light.slice();
  assert.ok(halfway.some(Boolean));
  assert.ok(halfway.every((v, i) => !v || !start[i]));
  draw(1);
  assert.ok(light.some(Boolean));
  assert.ok(light.every((v, i) => !v || (!start[i] && !halfway[i])));

  cluster.set(Star, { age: 50 });
  world.set(Time, { elapsed: 47 });
  playback.receive(snapshot(world, false, data));
  draw(1);
  assert.ok(!light.some(Boolean));
});

await test('young clusters keep lighting nearby gas in a disk full of older stars', () => {
  const ages = new Float32Array(1200).fill(100);
  const positions = new Float32Array(3 * ages.length);
  const light = new Float16Array(FLOW_SIZE ** 3);
  ages[0] = 4;
  positions[0] = 5;
  lightClouds(positions, ages, light);
  const lit = light.slice();
  assert.ok(lit.some(Boolean));

  ages[0] = 50;
  ages[1] = 4;
  positions[3] = -5;
  lightClouds(positions, ages, light);
  assert.ok(light.some(Boolean));
  assert.ok(light.every((value, i) => !value || !lit[i]));
});

await test('overlapping gas streams blend by mass and follow playback through a reversal', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const stream = (mass: number, x: number) =>
    world.spawn(
      Position,
      Velocity({ x }),
      Mass({ value: mass }),
      Gas({ smoothing: 1, density: 1e7, energy: energyOf(8000, NEUTRAL_WEIGHT) })
    );
  const heavy = stream(3e6, 0.25);
  stream(1e6, -0.25);
  spriteActions(world).attach();
  const playback = createPlayback();
  const data = new Float32Array(32 + FLOW_LENGTH);
  const field = data.subarray(32);
  playback.receive(snapshot(world, false, data, field));
  // All occupied cells see the same two streams at the same position.
  const at = field.findIndex((v, i) => i % 4 === 3 && v > 0) - 3;
  assert.ok(at >= 0);
  let velocity = 0;
  function draw(seconds: number, speed = 1) {
    playback.advance(
      seconds,
      speed,
      () => {},
      (flow) => {
        velocity = flow[at];
      }
    );
    return velocity;
  }
  assert.equal(draw(0), 0.125);
  heavy.set(Velocity, { x: -0.25 });
  world.set(Time, { elapsed: 1 });
  playback.receive(snapshot(world, false, data, field));
  data.fill(0);
  assert.equal(draw(0.1), -0.0625);
  assert.equal(draw(1, 0), -0.0625);
  assert.equal(draw(1), -0.25);
});

await test('a cloud follows its young stars as it clears while the remaining gas keeps moving', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const cloud = (x: number) =>
    world.spawn(
      Position({ x }),
      Velocity,
      Mass({ value: 1e6 }),
      Gas({ smoothing: 0.5, energy: energyOf(8000, NEUTRAL_WEIGHT), density: 1e8, metals: 0.0134 })
    );
  const forming = cloud(-5);
  const moving = cloud(1);
  spriteActions(world).attach();
  const playback = createPlayback();
  const data = new Float32Array(32);
  const displayed = new Map<string, Float32Array>();
  function draw(seconds: number, speed = 1) {
    playback.advance(seconds, speed, ({ layer, column, values }) => {
      if (layer === 'gas') displayed.set(column, values.slice());
      if (layer === 'stars' && column === 'position') displayed.set('cluster', values.slice());
      if (layer === 'stars' && column === 'age') displayed.set('age', values.slice());
    });
    return new Map(displayed);
  }

  playback.receive(snapshot(world, false, data));
  const start = draw(0);
  assert.deepEqual([...start.get('fade')!], [1, 1]);
  forming.add(Star({ age: 1 }));
  forming.remove(Gas);
  forming.set(Position, { x: -3 });
  moving.set(Position, { x: 3 });
  world.set(Time, { elapsed: 1 });
  const frame = snapshot(world, false, data);
  assert.equal(frame.gas, 1);
  assert.equal(playback.receive(frame), 2);
  // The cluster is shown from its birth, so its light emerges as the cloud clears
  assert.equal(draw(0).get('age')![0], 0);
  const halfway = draw(0.1);
  assert.deepEqual([...halfway.get('position')!], [2, 0, 0, -4, 0, 0]);
  assert.equal(halfway.get('cluster')![0], -4);
  // Both clouds are made of the same gas, and stay so as one takes the other's row
  assert.deepEqual(halfway.get('state'), start.get('state'));
  assert.equal(draw(1, 0).get('fade')![1], halfway.get('fade')![1]);
  const clearing = draw(0.1);
  assert.ok(clearing.get('age')![0] > halfway.get('age')![0]);
  assert.ok(clearing.get('fade')![1] > 0 && clearing.get('fade')![1] < halfway.get('fade')![1]);
  assert.equal(clearing.get('fade')![0], 1);
  assert.equal(clearing.get('position')![3], -3);
  forming.set(Star, { age: 2 });
  world.set(Time, { elapsed: 2 });
  const next = snapshot(world, false, data);
  assert.equal(playback.receive(next), 2);
  assert.equal(draw(0.2).get('fade')![1], 0);
  assert.equal(playback.receive(next), 1);
});

await test('gas is sent as it is for the renderer to light, with its kernel width and flow', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const energy = energyOf(8000, NEUTRAL_WEIGHT);
  const cloud = world.spawn(
    Position,
    Velocity({ x: 0.25 }),
    Mass({ value: 1e6 }),
    Gas({ smoothing: 0.5, energy, density: 1e8, metals: 0.0134 })
  );
  spriteActions(world).attach();
  const data = new Float32Array(16);
  snapshot(world, false, data);
  assert.equal(cloud.get(Sprite)!.size, 1);

  cloud.set(Gas, { smoothing: 1 });
  cloud.set(Velocity, { x: 0, z: 0.25 });
  const frame = snapshot(world, false, data);
  const sent = (column: string) => [...frame.uploads.find((u) => u.column === column)!.values];
  assert.deepEqual(sent('size'), [2]);
  assert.deepEqual(sent('state'), [1e8, energy, 0.0134, 1e6].map(Math.fround));
  assert.deepEqual(sent('key'), [cloud.get(Sprite)!.key]);
  assert.deepEqual(sent('drift'), [0, 0, 0.25]);
});

await test('stars spread with age and local spacing', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const spawn = (x: number) =>
    world.spawn(Star({ age: 1 }), Position({ x }), Velocity({ z: 0.2 }), Mass({ value: 10 }));
  const isolated = spawn(10);
  const crowded = spawn(0);
  for (let i = 0; i < 32; i++) spawn(i / 100);
  spriteActions(world).attach();
  const data = new Float32Array(16 * world.query(Star).length);
  snapshot(world, false, data);
  const initial = isolated.get(Sprite)!;

  world.query(Star).each((star) => {
    star.age = 100;
  });
  const old = snapshot(world, false, data);
  const field = isolated.get(Sprite)!;
  const core = crowded.get(Sprite)!;
  assert.ok(field.size > core.size && core.size > initial.size);
  assert.ok(field.drift[2] > initial.drift[2]);
  assert.equal(isolated.get(Position)!.x, 10);
  const repeat = snapshot(world, false, new Float32Array(data.length));
  assert.deepEqual(repeat.uploads, old.uploads);
});

await test('a velocity kick turns the stellar spread gradually in simulated time', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const star = world.spawn(Star({ age: 60 }), Position, Velocity({ x: 0.1 }), Mass);
  spriteActions(world).attach();
  const data = new Float32Array(16);
  function sample() {
    snapshot(world, false, data);
    return star.get(Sprite)!.drift;
  }

  const [initial] = sample();
  star.set(Velocity, { x: 0, z: 0.1 });
  star.set(Star, { age: 60 + 1 / 60 });
  const turned = sample();
  assert.ok(turned[0] > 0.98 * initial);
  assert.ok(turned[2] > 0 && turned[2] < 0.02 * initial);
  assert.deepEqual(sample(), turned);

  star.set(Star, { age: 70 });
  const [x, , z] = sample();
  assert.ok(x < 0.02 * initial && z > 0.98 * initial);
});

await test('new stars narrow the surrounding stellar field gradually', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const neighbor = world.spawn(Star({ age: 100 }), Position, Velocity, Mass);
  const newborn = world.spawn(Position, Velocity, Mass);
  spriteActions(world).attach();
  const data = new Float32Array(32);
  function spread() {
    snapshot(world, false, data);
    return neighbor.get(Sprite)!.size;
  }

  const before = spread();
  newborn.add(Star);
  assert.equal(spread(), before);
  newborn.set(Star, { age: 0.5 });
  const between = spread();
  newborn.set(Star, { age: 1 });
  assert.ok(before > between && between > spread());
});

await test('only collapsing gas becomes stars and each cluster keeps its birth properties', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const dense = { density: 1e10, energy: 0.00015, smoothing: 0.625 };
  const first = world.spawn(...stepTo(1), Gas(dense), Mass({ value: 100 }), Position, Velocity);
  const second = world.spawn(
    ...stepTo(1),
    Gas({ ...dense, metals: 0.01 }),
    Mass({ value: 50 }),
    Position,
    Velocity,
    Sprite({ key: 42 })
  );
  const waiting = world.spawn(...stepTo(2), Gas(dense), Mass);
  const diffuse = world.spawn(...stepTo(1), Gas, Mass);
  advanceTime(world);
  t.mock.method(Math, 'random', () => 0);
  formStars(world);

  const birthRadius = dense.smoothing;
  assert.deepEqual(first.get(Star), { age: 0, birthMass: 100, birthRadius, metals: 0 });
  assert.deepEqual(second.get(Star), { age: 0, birthMass: 50, birthRadius, metals: 0.01 });
  // A view attached after collapse can still recover the original cloud width.
  spriteActions(world).attach();
  snapshot(world, false, new Float32Array(24));
  assert.equal(first.get(Sprite)!.key, getEntityId(first));
  assert.equal(second.get(Sprite)!.key, 42);
  assert.equal(first.get(Sprite)!.birthRadius, dense.smoothing);
  assert.equal(second.get(Sprite)!.birthRadius, dense.smoothing);
  assert.deepEqual(new Set(world.query(Gas)), new Set([waiting, diffuse]));
  assert.equal(world.query(Star).length, 2);
});

await test('a star keeps its birth mass and age zero through the step that formed it', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  t.mock.method(Math, 'random', () => 0);
  const now = ticksFor(0, 1);
  const star = world.spawn(
    ...stepTo(now),
    Gas({ smoothing: 0.01, energy: 0.001 }),
    Position,
    Velocity,
    Mass({ value: 1e9 }),
    Acceleration
  );
  world.spawn(
    ...stepTo(2 * now),
    Gas({ smoothing: 0.1, energy: 1 }),
    Position({ x: 1 }),
    Velocity,
    Mass({ value: 1 }),
    Acceleration
  );

  runSchedule(world);

  assert.ok(world.get(Time)!.delta > 0);
  assert.equal(star.get(Star)!.age, 0);
  assert.equal(star.get(Mass)!.value, 1e9);
});

await test('a star returns mass, momentum and metals to the remaining gas', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const now = ticksFor(0, LONGEST_STEP / 2);
  const star = world.spawn(
    Gas,
    Position,
    Velocity({ x: 3 }),
    Mass({ value: 10 }),
    Acceleration,
    ...stepTo(now)
  );
  const gas = world.spawn(
    Gas,
    Position({ x: 1 }),
    Velocity,
    Mass({ value: 2 }),
    Acceleration,
    ...stepTo(2 * now)
  );
  advanceTime(world);
  gasActions(world).refreshTree();
  star.remove(Gas);
  star.add(Star({ age: now * TICK, birthMass: 10, metals: 0.01 }));

  enrichGas(world);

  const remaining = star.get(Mass)!.value;
  const enriched = gas.get(Mass)!.value;
  assert.ok(remaining < 10);
  assert.ok(gas.get(Gas)!.metals > 0);
  assert.ok(Math.abs(remaining + enriched - 12) < 1e-12);
  assert.ok(Math.abs(remaining * 3 + enriched * gas.get(Velocity)!.x - 30) < 1e-12);
});

await test('a cluster heats nearby gas once as its massive stars die', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Time, { delta: 1 });
  world.spawn(Star({ age: 29, birthMass: 1e6 }), Position);
  const gas = world.spawn(
    Gas({ smoothing: 1 }),
    Position({ x: 1 }),
    Velocity,
    Mass({ value: 1 }),
    Acceleration,
    Clock
  );
  gasActions(world).refreshTree();

  ageStars(world);
  explodeSupernovae(world);
  const heated = gas.get(Gas)!.energy;
  assert.ok(heated > 0);
  ageStars(world);
  explodeSupernovae(world);
  assert.equal(gas.get(Gas)!.energy, heated);
});
