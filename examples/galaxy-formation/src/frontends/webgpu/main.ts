import { vec3 } from 'math';
import { createFormationWorld, stepFormation } from '../../main';
import { Time } from '../../time/traits';
import { collectEvents, createSnapshot, fillSnapshot } from '../snapshot';
import { drawBlackHoles, focus, followBlackHoles } from './black-holes';
import { createCamera, updateCamera } from './camera';
import { colors, drawFlashes, startFlash } from './flashes';
import { createRenderer, draw, uploadLayer } from './renderer';

const world = createFormationWorld();
const snapshot = createSnapshot();

const canvas = document.createElement('canvas');
document.getElementById('app')!.appendChild(canvas);
const panel = document.createElement('div');
panel.className = 'panel';
const readout = document.createElement('pre');
readout.className = 'readout';
// Simulated megayears per second of real time, from paused to faster than most machines can step
const speeds = [0, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25];
const speed = document.createElement('label');
speed.className = 'speed';
const slider = document.createElement('input');
slider.type = 'range';
slider.min = '0';
slider.max = String(speeds.length - 1);
slider.value = String(speeds.indexOf(1));
const speedLabel = document.createElement('output');
speed.append('speed', slider, speedLabel);
panel.append(readout, speed);
document.body.appendChild(panel);

const renderer = await createRenderer(canvas, snapshot);
const camera = createCamera(canvas);

// Dark matter emits no light, so it stays hidden until asked for, and is not packed while hidden
renderer.layers.darkMatter.visible = false;
window.addEventListener('keydown', (event) => {
  if (event.key === 'd') {
    renderer.layers.darkMatter.visible = !renderer.layers.darkMatter.visible;
    if (renderer.layers.darkMatter.visible) uploadSnapshot();
  }
  if (event.key === 'h') panel.hidden = !panel.hidden;
});

function resize() {
  const ratio = Math.min(window.devicePixelRatio, 2);
  canvas.width = Math.floor(window.innerWidth * ratio);
  canvas.height = Math.floor(window.innerHeight * ratio);
}
resize();
window.addEventListener('resize', resize);

function format(mass: number) {
  const exponent = Math.floor(Math.log10(mass));
  return `${(mass / 10 ** exponent).toFixed(1)}×10^${exponent} M☉`;
}

function updateReadout() {
  const lines = [
    `${(snapshot.elapsed / 1000).toFixed(2)} Gyr`,
    `running at  ${pace.rate.toFixed(2)} Myr/s`,
    `stars       ${snapshot.stellarMass > 0 ? format(snapshot.stellarMass) : '-'}`,
  ];
  for (const hole of snapshot.holes) {
    lines.push(`black hole  ${format(hole.mass)}`);
    lines.push(`feeding at  ${(hole.eddingtonRatio * 100).toPrecision(2)}% of Eddington`);
  }
  const darkMatter = renderer.layers.darkMatter.visible ? 'hide' : 'show';
  lines.push('', `d           ${darkMatter} dark matter`);
  readout.textContent = lines.join('\n');
  const target = speeds[Number(slider.value)];
  speedLabel.textContent = target === 0 ? 'paused' : `${target} Myr/s`;
}

/** Particle buffers stay current between steps, even as the camera and flashes move. */
function uploadSnapshot() {
  fillSnapshot(world, snapshot, renderer.layers.darkMatter.visible);
  uploadLayer(renderer, renderer.layers.darkMatter, snapshot.darkMatter);
  uploadLayer(renderer, renderer.layers.gas, snapshot.gas);
  uploadLayer(renderer, renderer.layers.stars, snapshot.stars);
  uploadLayer(renderer, renderer.layers.nebulae, snapshot.nebulae);
  // A supernova is a point of light that flares and fades, far smaller than the galaxy, drawn with
  // the spikes a telescope gives a bright point so it catches the eye. What it leaves is the hot
  // gas around it, which the gas colors show
  for (const supernova of snapshot.supernovae) startFlash(supernova, colors.supernova, 1.2, 40, 12);
  // A black hole heating its surroundings flares brighter and longer, a point too at this scale
  for (const outburst of snapshot.outbursts) startFlash(outburst, colors.outburst, 2, 90, 24);
  snapshot.supernovae.length = 0;
  snapshot.outbursts.length = 0;
}

// Simulated time still owed to the slider's pace, the pace kept, and when the last frame began
const pace = { owed: 0, rate: 0, last: performance.now() };
// How long each frame may step the simulation, in milliseconds, most of a frame at 60 per second
const BUDGET = 12;

/**
 * Each frame draws the state the previous frame computed, then steps the simulation for the next.
 * The GPU draws while the CPU steps, so the simulation gets most of the frame and the picture
 * trails it by one frame.
 */
function frame(now: number) {
  const seconds = Math.min((now - pace.last) / 1000, 0.1);
  const rate = speeds[Number(slider.value)];
  pace.last = now;

  // Keeps the galaxy in view as it drifts, by looking at its black hole, whose shown place eases
  // after where it is. Sprites are placed from there
  followBlackHoles(snapshot.holes, seconds);
  vec3.copy(camera.target, focus);
  vec3.copy(renderer.origin, focus);
  drawFlashes(renderer, seconds);
  updateCamera(camera, seconds, canvas.width / canvas.height);
  drawBlackHoles(renderer, snapshot.holes, camera.orbit[0], rate > 0 ? seconds : 0);
  // Exposure adapts to the galaxy over about a second, as an eye or a camera does, so an old galaxy
  // hundreds of times fainter than a young one still shows. It never drops below the exposure that
  // shows the first halo of gas, so it only opens up once the galaxy fades below that
  const exposure = Math.min(Math.max(0.0027 / (snapshot.brightness || 1), 1 / 0.6), 400);
  renderer.exposure *= (exposure / renderer.exposure) ** (1 - Math.exp(-seconds));
  draw(renderer, camera);
  updateReadout();

  // Steps last as long as the fastest gas allows, so they run until the owed time is covered or
  // the budget is used up. A step may run past the time owed, and the frames after wait it out.
  // Time the machine cannot keep up with is let go, and the pace kept is the pace asked for less
  // the time let go
  const start = world.get(Time)!.elapsed;
  const asked = rate * seconds;
  pace.owed += asked;
  // The first step initializes forces at time zero, so elapsed time alone misses it.
  let changed = false;
  while (world.get(Time)!.elapsed - start < pace.owed && performance.now() - now < BUDGET) {
    stepFormation(world);
    collectEvents(world, snapshot);
    changed = true;
  }
  const stepped = world.get(Time)!.elapsed - start;
  const behind = performance.now() - now >= BUDGET;
  const dropped = behind ? Math.max(pace.owed - stepped, 0) : 0;
  pace.owed = behind ? 0 : pace.owed - stepped;
  if (seconds > 0) pace.rate += ((asked - dropped) / seconds - pace.rate) * (1 - Math.exp(-seconds));
  if (changed) uploadSnapshot();

  requestAnimationFrame(frame);
}

uploadSnapshot();
requestAnimationFrame(frame);
