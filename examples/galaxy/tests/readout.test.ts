import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BlackHole } from '../src/black-holes/traits';
import { Mass, Position, Velocity } from '../src/bodies/traits';
import { cameraActions, spriteActions } from '../src/frontends/webgpu/actions';
import { createCamera, updateCamera } from '../src/frontends/webgpu/camera';
import { formatReadout } from '../src/frontends/webgpu/readout';
import type { Renderer } from '../src/frontends/webgpu/renderer';
import { present, snapshot } from '../src/frontends/webgpu/snapshot';
import { OrbitCamera, Playback, WebGPURenderer } from '../src/frontends/webgpu/traits';
import { Gas } from '../src/gas/traits';
import { DarkMatter } from '../src/halo/traits';
import { measureGalaxy } from '../src/measurements/systems';
import { Star } from '../src/stars/traits';
import { Time } from '../src/time/traits';
import { energyOf, NEUTRAL_WEIGHT, SOLAR_METALLICITY } from '../src/units';
import { createWorld } from '../src/world';

await test('the HUD measures the whole galaxy even when dark matter is hidden', (t) => {
  const simulation = createWorld();
  const view = createWorld();
  t.after(() => {
    simulation.destroy();
    view.destroy();
  });
  const gas = { density: 1e8, smoothing: 0.5, energy: energyOf(8000, NEUTRAL_WEIGHT) };
  simulation.spawn(Gas(gas), Mass({ value: 3e6 }), Position, Velocity);
  simulation.spawn(
    Gas({ ...gas, metals: SOLAR_METALLICITY }),
    Mass({ value: 1e6 }),
    Position,
    Velocity
  );
  simulation.spawn(DarkMatter, Mass({ value: 8e7 }), Position);
  simulation.spawn(
    Star({ age: 4, birthMass: 2e6 }),
    Mass({ value: 1e6 }),
    Position({ x: 2 }),
    Velocity
  );
  simulation.spawn(
    Star({ age: 11, birthMass: 8e6 }),
    Mass({ value: 3e6 }),
    Position({ x: 1 }),
    Velocity
  );
  simulation.spawn(BlackHole({ mass: 1e5, accretionRate: 2500, inflowRate: 1e6 }), Position);
  spriteActions(simulation).attach();
  simulation.set(Time, { elapsed: 12 });
  measureGalaxy(simulation);
  const frame = snapshot(simulation, false, new Float32Array(64));
  assert.equal(frame.darkMatter, 0);
  assert.equal(frame.measurements.darkMatterMass, 8e7);
  assert.ok(Math.abs(frame.measurements.halfMassRadius - 1) < 0.01);

  const renderer = {
    layers: { gas: {}, stars: { columns: { state: {} } }, nebulae: {}, darkMatter: {} },
    device: { queue: { writeBuffer() {} } },
  } as unknown as Renderer;
  view.add(WebGPURenderer(renderer), OrbitCamera(createCamera()), Playback);
  present(view, structuredClone(frame));
  const { text } = formatReadout(view, 1080);
  assert.match(text, /^gas +4\.00×10⁶ M☉ \(50\.0%\)$/m);
  assert.match(text, /metallicity +0\.25 Z☉/);
  assert.match(text, /forming stars +0\.2 M☉\/yr/);
  assert.match(text, /dark matter +8\.00×10⁷ M☉/);
  assert.match(text, /PARTICLES\ndark matter +1\ngas +2\nstars +2$/m);
  assert.match(text, /inflow +1\.00 M☉\/yr/);
  assert.match(text, /accretion +0\.0025 M☉\/yr/);
});

await test('inflow and percentages keep their units aligned as values change', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.add(OrbitCamera(createCamera()));
  const hole = world.spawn(BlackHole);
  for (const [value, expected] of [
    [0, '0.00'],
    [0.25, '0.25'],
    [9.7, '9.70'],
    [10, '10.0'],
    [100, ' 100'],
  ] as const) {
    hole.set(BlackHole, { inflowRate: value * 1e6, eddingtonRatio: value / 100 });
    const { text } = formatReadout(world, 1080);
    assert.ok(text.includes(`inflow          ${expected} M☉/yr`));
    assert.ok(text.includes(`feeding at      ${expected}% of Eddington`));
  }
});

await test('the zoom slider covers the camera range and stops a previous zoom', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  world.add(OrbitCamera(camera));
  const controls = cameraActions(world);
  const initial = formatReadout(world, 800).scale;
  controls.zoom(-2);
  updateCamera(camera, 1 / 60, 1);
  assert.ok(formatReadout(world, 800).scale.zoom > initial.zoom);

  for (const [level, distance] of [
    [0, 2000],
    [0.5, Math.sqrt(2000 * 1e-12)],
    [1, 1e-12],
  ]) {
    controls.zoomTo(level);
    updateCamera(camera, 1 / 60, 1);
    assert.ok(Math.abs(camera.orbit[0] / distance - 1) < 1e-6);
    assert.ok(Math.abs(formatReadout(world, 800).scale.zoom - level) < 1e-6);
  }
  controls.zoomTo(initial.zoom);
  updateCamera(camera, 1 / 60, 1);
  assert.equal(formatReadout(world, 800).scale.label, initial.label);
});

await test('the ruler stays fixed while its label follows the center plane through zoom', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  world.add(OrbitCamera(camera));
  for (const [kpc, unit] of [
    [34, 'kpc'],
    [0.2, 'pc'],
    [1e-6, 'AU'],
    [1e-10, 'km'],
  ] as const) {
    camera.orbit[0] = kpc;
    updateCamera(camera, 0, 16 / 9);
    const { scale } = formatReadout(world, 1080);
    assert.equal(scale.width, 120);
    assert.ok(scale.label.endsWith(' ' + unit));
    const inKpc =
      parseFloat(scale.label.replaceAll(',', '')) *
      { kpc: 1, pc: 0.001, AU: 1 / 206264806, km: 1 / 3.085677581e16 }[unit];
    const projected = (inKpc * camera.projection[5] * 540) / kpc;
    // Three significant digits round the displayed length by at most 0.5%.
    assert.ok(Math.abs(projected / scale.width - 1) < 0.005);
  }
});
