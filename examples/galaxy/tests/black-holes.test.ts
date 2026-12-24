import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BlackHole, blackHoleActions, createWorld, Pace, runSchedule, Time } from '../src';
import { PAIR_SOFTENING } from '../src/black-holes/config';
import { resolveBlackHolePairs } from '../src/black-holes/pairs';
import { updateRadiation } from '../src/black-holes/radiation';
import { feedBlackHoles, sinkBlackHoles } from '../src/black-holes/systems';
import { Acceleration, Mass, Position, Velocity } from '../src/bodies/traits';
import { cameraActions, spriteActions } from '../src/frontends/webgpu/actions';
import { drawBlackHoles, followBlackHoles } from '../src/frontends/webgpu/black-holes';
import { createCamera, placementOffset, updateCamera } from '../src/frontends/webgpu/camera';
import { formatReadout } from '../src/frontends/webgpu/readout';
import type { Renderer } from '../src/frontends/webgpu/renderer';
import { present, snapshot } from '../src/frontends/webgpu/snapshot';
import { OrbitCamera, Playback, WebGPURenderer } from '../src/frontends/webgpu/traits';
import { gasActions } from '../src/gas/actions';
import { Gas } from '../src/gas/traits';
import { SOFTENING } from '../src/gravity/config';
import { DarkMatter } from '../src/halo/traits';
import { measureNuclei } from '../src/nucleus/systems';
import { NuclearMember } from '../src/nucleus/traits';
import { observeGalaxy } from '../src/schedule';
import { Star } from '../src/stars/traits';
import { LONGEST_STEP, TICK } from '../src/time/steps';
import { Clock } from '../src/time/traits';
import { G, KILOPARSEC, LIGHT_SPEED } from '../src/units';

await test('a circular black hole pair remains separate and turns about its center of mass', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const action = blackHoleActions(world);
  const a = action.spawn({ mass: 1e8, radius: 0.1 });
  const b = action.spawn({ mass: 1e8, radius: 0.1 });
  assert.equal(b.get(BlackHole)!.mass, 1e8);
  const initial = b.get(Velocity)!.z + a.get(Velocity)!.z;
  assert.ok(Math.abs(initial) < 1e-12);
  let crossed = false;
  for (let step = 0; step < 24; step++) {
    runSchedule(world);
    const p = a.get(Position)!;
    const q = b.get(Position)!;
    const distance = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
    assert.ok(Math.abs(distance - 0.1) < 0.004, String(distance));
    assert.ok(Math.abs(a.get(Velocity)!.z + b.get(Velocity)!.z - initial) < 1e-10);
    if (p.x > q.x) crossed = true;
  }
  assert.ok(crossed);
  assert.equal(world.query(BlackHole).length, 2);
});

await test('a high speed flyby can cross the merger radius without being captured', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const action = blackHoleActions(world);
  const a = action.spawn({ mass: 1e6, radius: 1 });
  const b = action.spawn({ mass: 1e6, radius: 0.1 });
  a.set(Velocity, { z: 0 });
  b.set(Velocity, { x: -0.4, z: 0.001 });
  runSchedule(world);
  runSchedule(world);
  assert.equal(world.query(BlackHole).length, 2);
  assert.ok(b.get(Position)!.x < a.get(Position)!.x);
  assert.ok(a.get(Velocity)!.z > 0);
});

await test('a bound infall merges and carries the mass, momentum and feedback into the remnant', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const action = blackHoleActions(world);
  const a = action.spawn({ mass: 1e7, radius: 1 });
  const b = action.spawn({ mass: 2e7, radius: 0.02, infall: true });
  a.set(BlackHole, { reservoir: 150, spin: [1, 0, 0] });
  b.set(BlackHole, { reservoir: 50, spin: [0, 2, 0] });
  a.set(Velocity, { x: 0.001 });
  b.set(Velocity, { x: -0.001 });
  for (let i = 0; i < 20 && world.query(BlackHole).length > 1; i++) runSchedule(world);
  assert.equal(world.query(BlackHole).length, 1);
  const remnant = a.get(BlackHole)!;
  assert.equal(remnant.mass, 3e7);
  assert.equal(a.get(Mass)!.value, 3e7);
  assert.deepEqual(remnant.mergedIds, [2]);
  assert.equal(remnant.reservoir, 200);
  assert.deepEqual([...remnant.spin], [1, 2, 0]);
  assert.ok(Math.abs(a.get(Velocity)!.x + 0.001 / 3) < 1e-10);
  assert.ok(Math.abs(a.get(Position)!.x - (0.04 - 0.001 * world.get(Time)!.elapsed) / 3) < 1e-9);
});

await test('a companion pulls more strongly on compact gas and takes the opposite impulse', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const holes = blackHoleActions(world);
  const primary = holes.spawn({ mass: 1e6, radius: 1 });
  const other = holes.spawn({ mass: 1e8, radius: 3, infall: true });
  const y = Math.sqrt(0.06 ** 2 - PAIR_SOFTENING ** 2);
  const cloud = (x: number, smoothing: number) =>
    world.spawn(
      Gas({ smoothing }),
      Mass({ value: 4e6 }),
      Position({ x, y }),
      Velocity,
      Acceleration,
      Clock
    );
  const compact = cloud(3, 0.03);
  const extended = cloud(3, 0.12);
  const distant = cloud(1.5, 0.03);
  const delta = 1e-4;
  world.set(Time, { delta });
  resolveBlackHolePairs(world);

  // Restore the tree contribution to measure the full acceleration due to the companion.
  const tree = (G * 1e8 * y) / (y ** 2 + SOFTENING ** 2) ** 1.5;
  const point = (G * 1e8 * y) / 0.06 ** 3;
  const fast = compact.get(Velocity)!.y;
  const slow = extended.get(Velocity)!.y;
  assert.ok(fast < slow && slow < 0);
  assert.ok(Math.abs((tree - fast / delta) / point - 1) < 1e-6);
  // A sphere of half the Wendland radius contains 177/256 of the cloud's mass.
  assert.ok(Math.abs((tree - slow / delta) / point - 177 / 256) < 1e-6);
  assert.equal(distant.get(Velocity)!.y, 0);
  const recoil = primary.get(Velocity)!.y * 1e6 + other.get(Velocity)!.y * 1e8;
  assert.ok(Math.abs(recoil + 4e6 * (fast + slow)) < 1e-9);
});

await test('a fast cloud crossing the encounter sphere between steps still bends toward the hole', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const hole = blackHoleActions(world).spawn({ mass: 1e8, radius: 1 });
  // The drift starts and ends outside the short-range correction.
  const cloud = world.spawn(
    Gas({ smoothing: 0.05 }),
    Position({ x: 1.1 * SOFTENING, y: 0.1 }),
    Velocity({ x: 2.2 * SOFTENING }),
    Mass({ value: 1e6 }),
    Acceleration,
    Clock
  );
  world.set(Time, { delta: 1 });
  resolveBlackHolePairs(world);
  assert.ok(cloud.get(Velocity)!.y < 0);
  assert.ok(hole.get(Velocity)!.y > 0);
});

await test('a close pass wakes gas early and retracts the unused half step of heating', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  blackHoleActions(world).spawn({ mass: 1e8, radius: 1 });
  const gas = world.spawn(
    Gas({ smoothing: 0.1, energy: 1, energyRate: 0.1 }),
    Position({ x: 0.05 }),
    Mass({ value: 4e6 }),
    Velocity,
    Acceleration,
    Clock({ end: LONGEST_STEP / TICK })
  );
  resolveBlackHolePairs(world);
  const duration = gas.get(Clock)!.end * TICK;
  assert.ok(duration > 0 && duration < LONGEST_STEP);
  assert.equal(gas.get(Gas)!.energy, 1 - 0.05 * (LONGEST_STEP - duration));
});

await test('two small holes share a cloud without gaining the mass of a whole gas particle', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const actions = blackHoleActions(world);
  const a = actions.spawn({ mass: 1e5, radius: 1 });
  const b = actions.spawn({ mass: 1e5, radius: 0.04, infall: true });
  // Both holes have the same nearest gas particle.
  for (const [x, mass, vx] of [
    [0.02, 4e6, 0.002],
    [0.1, 3e6, -0.001],
  ]) {
    world.spawn(
      Gas({ energy: 0.00015 }),
      Position({ x }),
      Mass({ value: mass }),
      Velocity({ x: vx }),
      Acceleration,
      Clock
    );
  }
  gasActions(world).refreshTree();
  world.set(Time, { delta: 0.1 });
  feedBlackHoles(world);
  updateRadiation(world);

  assert.ok(a.get(BlackHole)!.mass > 1e5 && b.get(BlackHole)!.mass > 1e5);
  assert.ok(a.get(BlackHole)!.luminosity > 0 && b.get(BlackHole)!.luminosity > 0);
  assert.ok(world.queryFirst(Gas)!.get(Gas)!.incident[3] > 0);
  assert.equal(a.get(Mass)!.value, a.get(BlackHole)!.mass);
  assert.equal(b.get(Mass)!.value, b.get(BlackHole)!.mass);
  assert.equal(world.query(Gas).length, 2);
  let total = 0,
    momentum = 0;
  world.query(Mass, Velocity).each(({ value }, { x }) => {
    total += value;
    momentum += value * x;
  });
  assert.ok(Math.abs(total - 7.2e6) < 1e-8);
  assert.ok(Math.abs(momentum - 5000) < 1e-9);
});

await test('a batch of adaptive steps reports the light of the final orbit', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const holes = blackHoleActions(world);
  holes.spawn({ mass: 1e5, radius: 1 });
  holes.spawn({ mass: 1e5, radius: 0.04 });
  for (const x of [0.02, 0.1, 0.17]) {
    world.spawn(
      Gas({ energy: 0.00015, smoothing: 0.2 }),
      Position({ x }),
      Mass({ value: 1e4 }),
      Velocity,
      Acceleration,
      Clock
    );
  }
  runSchedule(world, 0);
  runSchedule(world, 2000);
  const { elapsed, delta } = world.get(Time)!;
  assert.ok(elapsed > delta);
  const cloud = world.queryFirst(Gas)!;
  const light = [...cloud.get(Gas)!.incident];
  assert.ok(light[3] > 0);
  updateRadiation(world);
  assert.deepEqual([...cloud.get(Gas)!.incident], light);
});

await test('editing gas while paused changes illumination without feeding the holes', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const a = blackHoleActions(world).spawn({ mass: 1e5, radius: 1 });
  const b = blackHoleActions(world).spawn({ mass: 1e5, radius: 0.04 });
  world.set(Time, { delta: 0.1 });
  for (const x of [0.02, 0.1]) {
    world.spawn(
      Gas({ energy: 0.00015 }),
      Position({ x }),
      Mass({ value: 1e6 }),
      Velocity,
      Acceleration,
      Clock
    );
  }
  observeGalaxy(world, { gasEdited: false, spawned: true });
  for (const body of [a, b]) {
    const hole = body.get(BlackHole)!;
    assert.ok(hole.gasDensity > 0 && hole.inflowRadius > 0);
    assert.ok(hole.luminosity > 0);
    assert.equal(hole.mass, 1e5);
    assert.equal(hole.reservoir, 0);
    assert.equal(hole.inflowPhase, 0);
  }
  assert.ok(world.queryFirst(Gas)!.get(Gas)!.incident[3] > 0);
  world.add(OrbitCamera(createCamera()));
  world.get(OrbitCamera)!.focusId = 2;
  const { text } = formatReadout(world, 720);
  assert.match(text, /gas density +[\d.]+ H\/cm³/);
  assert.match(text, /sample radius +60 pc/);
  world.query(Gas).destroyAll();
  observeGalaxy(world, { gasEdited: true, spawned: false });
  for (const body of [a, b]) {
    const hole = body.get(BlackHole)!;
    assert.equal(hole.gasDensity, 0);
    assert.equal(hole.inflowRadius, 0);
    assert.equal(hole.accretionRate, 0);
    assert.equal(hole.luminosity, 0);
    assert.equal(hole.mass, 1e5);
  }
});

await test('a depleted cloud cannot supply a second hole in the same step', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  for (const id of [1, 2]) {
    world.spawn(BlackHole({ id, mass: 2 }), Mass({ value: 1 }), Position, Velocity);
  }
  world.spawn(Gas, Position({ x: 1 }), Mass({ value: 1 }), Velocity, Acceleration, Clock);
  gasActions(world).refreshTree();
  feedBlackHoles(world);
  assert.equal(world.query(Gas).length, 0);
  const masses = world
    .query(BlackHole)
    .toArray()
    .map((hole) => hole.get(Mass)!.value);
  assert.deepEqual(
    masses.sort((a, b) => a - b),
    [1, 2]
  );
});

await test('nearby nuclei keep distinct stars and pass each population to their remnant once', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const actions = blackHoleActions(world);
  actions.spawn({ mass: 1e7, radius: 1 });
  const companion = actions.spawn({ mass: 1e7, radius: 0.15, infall: true });
  const birth = (x: number, value: number, speed = 0.01) =>
    world.spawn(Star, Position({ x }), Velocity({ z: speed }), Mass({ value }));
  const first = birth(0.01, 100);
  const second = birth(0.14, 200);
  const passing = birth(0.16, 100, 1);
  spriteActions(world).attach();
  measureNuclei(world);
  assert.equal(first.get(NuclearMember)!.host, 1);
  assert.equal(second.get(NuclearMember)!.host, 2);
  assert.ok(!passing.has(NuclearMember));
  const capture = () => snapshot(world, false, new Float32Array(13 * 3));
  const before = capture();
  assert.deepEqual(
    before.holes.map((h) => h.hole.nuclearMass),
    [100, 200]
  );
  assert.equal(before.stellarState.subarray(before.stars).filter(Boolean).length, 2);
  companion.set(Position, { x: 0.006 });
  world.set(Time, { delta: 0.001 });
  resolveBlackHolePairs(world);
  measureNuclei(world);
  const after = capture();
  assert.equal(after.holes.length, 1);
  assert.equal(after.holes[0].hole.nuclearMass, 300);
  assert.equal(second.get(NuclearMember)!.host, 1);
  assert.equal(after.stars, 3);
});

await test('a bound stellar population and its hole orbit their common center in the headless simulation', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const radius = 0.1;
  const hole = blackHoleActions(world).spawn({ mass: 1e8, radius: 1 });
  const omega = Math.sqrt((G * (1e8 + 1e5)) / (radius ** 2 + PAIR_SOFTENING ** 2) ** 1.5);
  const recoil = (omega * radius * 1e5) / (1e8 + 1e5);
  hole.set(Velocity, { z: recoil });
  const star = world.spawn(
    Star({ age: 80, birthMass: 1e5 }),
    Mass({ value: 1e5 }),
    Position({ x: radius }),
    Velocity({ z: recoil - omega * radius }),
    Acceleration,
    Clock
  );
  let crossed = false;
  for (let i = 0; i < 35; i++) {
    runSchedule(world);
    const p = hole.get(Position)!;
    const q = star.get(Position)!;
    assert.ok(Math.abs(Math.hypot(q.x - p.x, q.z - p.z) / radius - 1) < 0.005);
    assert.ok(Math.abs(p.x * 1e8 + (q.x - radius) * 1e5) < 1e-6);
    if (q.x < p.x) crossed = true;
    assert.equal(hole.get(BlackHole)!.nuclearMass, 1e5);
  }
  assert.ok(crossed);
  assert.equal(hole.get(Mass)!.value, 1e8);
  assert.equal(star.get(Mass)!.value, 1e5);
});

await test('orbital drag uses the local rest frame and cannot reverse the relative motion', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const action = blackHoleActions(world);
  const a = action.spawn({ mass: 1e8, radius: 1 });
  const b = action.spawn({ mass: 1e8, radius: 2 });
  a.set(Velocity, { x: 0.2, z: 0 });
  b.set(Velocity, { x: 0.1, z: 0 });
  for (let i = 0; i < 70; i++)
    world.spawn(DarkMatter, Position({ x: i / 100 }), Velocity({ x: 0.1 }), Mass({ value: 1e7 }));
  world.set(Time, { delta: 1 });
  sinkBlackHoles(world);
  const speed = a.get(Velocity)!.x;
  assert.ok(speed > 0.1 && speed < 0.2);
  assert.equal(b.get(Velocity)!.x, 0.1);
  assert.equal(b.get(Position)!.x, 2);
});

await test('a thin disk redirects power toward its poles while preserving its luminosity', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const body = world.spawn(
    BlackHole({ mass: 1e6, accretionRate: 100, eddingtonRatio: 0.1, spin: [1, 0, 0] }),
    Position
  );
  const clouds = [0, 0.5, 1].map((x) => world.spawn(Gas, Position({ x, z: Math.sqrt(1 - x * x) })));
  const flux = () => clouds.map((cloud) => cloud.get(Gas)!.incident[3]);
  updateRadiation(world);
  const [equator, middle, pole] = flux();
  const average = body.get(BlackHole)!.luminosity / (4 * Math.PI * KILOPARSEC ** 2);
  assert.ok(pole > middle && middle > equator && equator > 0);
  // Simpson's rule integrates the quadratic angular law exactly.
  assert.ok(Math.abs((equator + 4 * middle + pole) / (6 * average) - 1) < 1e-8);
  body.set(BlackHole, { spin: [0, 0, 1] });
  updateRadiation(world);
  const rotated = flux();
  assert.equal(rotated[0], pole);
  assert.equal(rotated[2], equator);
  body.set(BlackHole, { eddingtonRatio: 0.0001 });
  updateRadiation(world);
  for (const value of flux()) assert.ok(Math.abs(value / average - 1) < 1e-8);
});

await test('a cloud receives light from both holes without spending thermal feedback', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const source = (x: number) =>
    world.spawn(BlackHole({ mass: 1e6, accretionRate: 100, reservoir: 12 }), Position({ x }));
  const cloud = world.spawn(
    Gas({ smoothing: 0.4, energy: 0.00015, density: 1e7 }),
    Position,
    Velocity,
    Mass({ value: 1e4 })
  );
  const left = source(-1);
  updateRadiation(world);
  const flux = left.get(BlackHole)!.luminosity / (4 * Math.PI * KILOPARSEC ** 2);
  assert.ok(flux > 0);
  assert.deepEqual([...cloud.get(Gas)!.incident], [-flux, 0, 0, flux]);
  const right = source(1);
  updateRadiation(world);
  assert.deepEqual([...cloud.get(Gas)!.incident], [0, 0, 0, 2 * flux]);
  assert.equal(cloud.get(Gas)!.energy, 0.00015);
  assert.equal(left.get(BlackHole)!.reservoir, 12);
  left.destroy();
  right.set(Position, { x: 2 });
  updateRadiation(world);
  assert.deepEqual([...cloud.get(Gas)!.incident], [flux / 4, 0, 0, flux / 4]);

  spriteActions(world).attach();
  const frame = snapshot(world, false, new Float32Array(16));
  const light = frame.uploads.find((column) => column.column === 'incident')!;
  assert.deepEqual([...light.values], [flux / 4, 0, 0, flux / 4].map(Math.fround));
  const wide = frame.flow.subarray(frame.flow.length / 2);
  const cell = wide.findIndex((v, i) => i % 4 === 0 && v > 0);
  assert.ok(cell >= 0);
  assert.equal(wide[cell], wide[cell + 3]);
  right.set(BlackHole, { accretionRate: 0 });
  updateRadiation(world);
  assert.deepEqual([...cloud.get(Gas)!.incident], [0, 0, 0, 0]);
  assert.ok(!snapshot(world, false, new Float32Array(16)).flow.subarray(wide.length).some(Boolean));
});

await test('paused snapshots keep the chosen lens and markers attached to the same black hole', (t) => {
  const simulation = createWorld();
  const view = createWorld();
  t.after(() => {
    simulation.destroy();
    view.destroy();
  });
  const actions = blackHoleActions(simulation);
  const a = actions.spawn({ mass: 2e7, radius: 1 });
  const b = actions.spawn({ mass: 4e7, radius: 3 });
  const c = actions.spawn({ mass: 9e7, radius: 2 });
  a.set(BlackHole, { accretionRate: 100, eddingtonRatio: 0.01, inflowPhase: 2, inflowRate: 1e7 });
  c.set(BlackHole, { accretionRate: 200, eddingtonRatio: 0.02, inflowPhase: 5, inflowRate: 3e7 });
  const at = c.get(Position)!;
  simulation.spawn(
    Star,
    Position({ ...at, x: at.x + 0.04 }),
    Velocity(c.get(Velocity)!),
    Mass({ value: 1234 })
  );
  spriteActions(simulation).attach();
  const camera = createCamera();
  const renderer = {
    layers: { gas: {}, stars: { columns: { state: {} } }, nebulae: {}, darkMatter: {} },
    device: { queue: { writeBuffer() {} } },
    origin: [0, 0, 0],
    cssHeight: 600,
    elapsed: 0,
    lenses: [],
    flashes: { count: 0 },
  } as unknown as Renderer;
  view.add(WebGPURenderer(renderer), OrbitCamera(camera), Playback);
  function sync() {
    updateRadiation(simulation);
    measureNuclei(simulation);
    const frame = snapshot(simulation, false, new Float32Array(13));
    present(view, structuredClone(frame));
    followBlackHoles(view);
    drawBlackHoles(view);
    assert.equal(renderer.flashes.count, 0);
    return formatReadout(view, 600);
  }
  camera.focusId = 3;
  const data = sync();
  assert.deepEqual(data.ids, [1, 2, 3]);
  assert.match(data.text, /BLACK HOLE #3/);
  assert.equal(c.get(BlackHole)!.nuclearMass, 1234);
  assert.match(data.text, /nuclear stars +1230 M☉/);
  assert.equal(renderer.lens.mass, (G * 9e7) / LIGHT_SPEED ** 2);
  assert.deepEqual(renderer.lens.radiation, [...c.get(BlackHole)!.radiationPattern]);
  const phases = () =>
    renderer.lenses
      .filter((lens) => lens.heat > 0)
      .map((lens) => [lens.id, lens.phase, lens.flux])
      .sort((x, y) => x[0] - y[0]);
  assert.deepEqual(phases(), [
    [1, 2, 0.5],
    [3, 5, 0.75],
  ]);
  camera.focusId = 1;
  sync();
  assert.equal(renderer.lens.id, 1);
  assert.deepEqual(renderer.lens.radiation, [...a.get(BlackHole)!.radiationPattern]);
  assert.deepEqual(phases(), [
    [1, 2, 0.5],
    [3, 5, 0.75],
  ]);
  camera.focusId = 3;
  sync();
  const before = [...camera.target];
  b.destroy();
  assert.deepEqual(sync().ids, [1, 3]);
  assert.deepEqual([...camera.target], before);
  c.destroy();
  const fallback = sync();
  assert.equal(fallback.focusId, a.get(BlackHole)!.id);
  assert.match(fallback.text, /nuclear stars +0 M☉/);
  assert.equal(renderer.lens.mass, (G * 2e7) / LIGHT_SPEED ** 2);
  assert.deepEqual(phases(), [[1, 2, 0.5]]);
});

await test('focus wraps in either direction through the surviving black hole labels', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  world.add(OrbitCamera(camera));
  const { cycleFocus } = cameraActions(world);
  world.spawn(BlackHole({ id: 1 }));
  cycleFocus(-1);
  assert.equal(camera.focusId, 1);
  world.spawn(BlackHole({ id: 4 }));
  const middle = world.spawn(BlackHole({ id: 2 }));
  cycleFocus(-1);
  assert.equal(camera.focusId, 4);
  cycleFocus(1);
  cycleFocus(1);
  assert.equal(camera.focusId, 2);
  cycleFocus(-1);
  middle.destroy();
  cycleFocus(1);
  assert.equal(camera.focusId, 4);
});

await test('switching focus glides from the current view even while paused', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  const renderer = { origin: [0, 0, 0] } as Renderer;
  world.add(OrbitCamera(camera), WebGPURenderer(renderer));
  world.set(Pace, { speed: 0, seconds: 1 / 60 });
  world.spawn(BlackHole({ id: 1 }), Position({ x: -2 }));
  world.spawn(BlackHole({ id: 2 }), Position({ x: 2 }));
  const distance = camera.orbit[0];
  followBlackHoles(world);
  assert.equal(camera.target[0], -2);

  cameraActions(world).cycleFocus(1);
  for (let i = 0; i < 12; i++) {
    const previous = camera.target[0];
    followBlackHoles(world);
    assert.ok(camera.target[0] > previous && camera.target[0] < 2);
    assert.deepEqual(renderer.origin, camera.target);
  }
  const halfway = camera.target[0];
  cameraActions(world).cycleFocus(-1);
  followBlackHoles(world);
  assert.ok(camera.target[0] < halfway && camera.target[0] > -2);
  for (let i = 0; i < 60; i++) followBlackHoles(world);
  assert.equal(camera.target[0], -2);
  assert.equal(camera.orbit[0], distance);
});

await test('placing during a pan on a rotated view keeps the orbit at the pressed point', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  world.add(OrbitCamera(camera), WebGPURenderer({ origin: [0, 0, 0] } as Renderer));
  const actions = blackHoleActions(world);
  actions.spawn({ mass: 1e6, radius: 1 });
  const focus = actions.spawn({ mass: 1e7, radius: 3, infall: true });
  world.set(Pace, { speed: 0, seconds: 0.1 });
  followBlackHoles(world);
  camera.focusId = focus.get(BlackHole)!.id;
  camera.orbit[0] = 0.14;
  camera.orbit[1] = 1.13;
  camera.orbit[2] = 0.82;
  followBlackHoles(world);
  updateCamera(camera, 0, 0.55);

  camera.placing = true;
  const offset = placementOffset(camera, 0.74, 0.32);
  const companion = actions.spawn({ mass: 6e7, offset, around: camera.focusId });
  const v = companion.get(Velocity)!;
  assert.ok(Math.abs(offset.x * v.x + offset.y * v.y + offset.z * v.z) < 1e-12);
  followBlackHoles(world);
  updateCamera(camera, 1, 0.55);
  const marker = formatReadout(world, 800).markers.find(
    (m) => m.id === companion.get(BlackHole)!.id
  )!;
  assert.ok(marker.visible);
  assert.ok(Math.abs(marker.x - 0.74) < 1e-5);
  assert.ok(Math.abs(marker.y - 0.32) < 1e-5);
});
