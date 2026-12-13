import { R, type World } from 'koota';
import { DarkMatter } from '../../dark-matter/traits';
import { Gas } from '../../gas/traits';
import { runSchedule } from '../../schedule';
import { Star } from '../../stars/traits';
import { Time } from '../../time/traits';
import { Brightness, shadeDarkMatter, shadeLuminous, Sprite } from '../sprites';
import { updateCamera } from './camera';
import { startFlashes } from './flashes';
import { draw } from './renderer';
import { Frame, OrbitCamera, Pace, WebGPURenderer } from './traits';

/** Starts a frame at a time in milliseconds. A long gap between frames counts as a tenth of a second. */
export function updateFrame(world: World, now: number) {
  const frame = world.get(Frame)!;
  world.set(Frame, { now, seconds: Math.min((now - frame.now) / 1000, 0.1) });
}

export function moveCamera(world: World) {
  const { canvas } = world.get(WebGPURenderer)!;
  updateCamera(world.get(OrbitCamera)!, world.get(Frame)!.seconds, canvas.width / canvas.height);
}

/**
 * Exposure adapts to the galaxy over about a second, as an eye or a camera does, so an old galaxy
 * hundreds of times fainter than a young one still shows. It never drops below the exposure that
 * shows the first halo of gas, so it only opens up once the galaxy fades below that.
 */
export function adaptExposure(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const brightness = world.get(Brightness)!.typical;
  const exposure = Math.min(Math.max(0.0027 / (brightness || 1), 1 / 0.6), 400);
  renderer.exposure *= (exposure / renderer.exposure) ** (1 - Math.exp(-world.get(Frame)!.seconds));
}

export function render(world: World) {
  draw(world.get(WebGPURenderer)!, world.get(OrbitCamera)!);
}

/**
 * Steps the simulation for the rest of the frame's budget. A frame draws the state the one before
 * it computed and then steps for the next, so the GPU draws while the CPU steps and the picture
 * trails the simulation by one frame.
 *
 * Steps last as long as the fastest gas allows, so they run until the owed time is covered or the
 * budget is used up. A step may run past the time owed, and the frames after wait it out. Time
 * the machine cannot keep up with is let go, and the pace kept is the pace asked for less the
 * time let go.
 */
export function stepGalaxy(world: World) {
  const { now, seconds } = world.get(Frame)!;
  const pace = world.get(Pace)!;
  const start = world.get(Time)!.elapsed;
  const asked = pace.speed * seconds;
  pace.owed += asked;
  // A frame may step for 12 milliseconds, most of a frame at 60 per second. The first step
  // initializes forces at time zero, so elapsed time alone misses it
  let stepped = false;
  while (world.get(Time)!.elapsed - start < pace.owed && performance.now() - now < 12) {
    runSchedule(world);
    startFlashes(world);
    stepped = true;
  }
  const covered = world.get(Time)!.elapsed - start;
  const behind = performance.now() - now >= 12;
  const dropped = behind ? Math.max(pace.owed - covered, 0) : 0;
  pace.owed = behind ? 0 : pace.owed - covered;
  if (seconds > 0) pace.rate += ((asked - dropped) / seconds - pace.rate) * (1 - Math.exp(-seconds));
  world.set(Pace, pace);
  if (stepped) world.set(Frame, { stale: true });
}

/** Shades the sprites when the world has moved on since they were last shaded. */
export function shadeSprites(world: World) {
  if (!world.get(Frame)!.stale) return;
  shadeLuminous(world);
  // Dark matter emits no light, so it stays hidden until asked for, and is not shaded while hidden
  if (world.get(WebGPURenderer)!.layers.darkMatter.visible) shadeDarkMatter(world);
}

/**
 * Uploads the sprite columns of each kind of body to its layer's buffers as they are, a table at
 * a time. Each table's rows follow those of the tables before it. Destination offsets are bytes
 * and source lengths count numbers, three to a position, a light or a drift.
 */
export function uploadSprites(world: World) {
  if (!world.get(Frame)!.stale) return;
  const {
    device: { queue },
    layers,
  } = world.get(WebGPURenderer)!;

  const gas = world.query(Sprite, Gas).select(R(Sprite));
  layers.gas.count = gas.length;
  gas.eachTable(({ position, light, size, dust }, { count, offset }) => {
    queue.writeBuffer(layers.gas.columns.position, offset * 12, position, 0, count * 3);
    queue.writeBuffer(layers.gas.columns.light, offset * 12, light, 0, count * 3);
    queue.writeBuffer(layers.gas.columns.size, offset * 4, size, 0, count);
    queue.writeBuffer(layers.gas.columns.detail, offset * 4, dust, 0, count);
  });

  // The nebulae are drawn from the stars' buffers, but for their light
  const stars = world.query(Sprite, Star).select(R(Sprite));
  layers.stars.count = layers.nebulae.count = stars.length;
  stars.eachTable(({ position, light, size, key, drift, nebula }, { count, offset }) => {
    queue.writeBuffer(layers.stars.columns.position, offset * 12, position, 0, count * 3);
    queue.writeBuffer(layers.stars.columns.light, offset * 12, light, 0, count * 3);
    queue.writeBuffer(layers.stars.columns.size, offset * 4, size, 0, count);
    queue.writeBuffer(layers.stars.columns.detail, offset * 4, key, 0, count);
    queue.writeBuffer(layers.stars.columns.drift, offset * 12, drift, 0, count * 3);
    queue.writeBuffer(layers.nebulae.columns.light, offset * 12, nebula, 0, count * 3);
  });

  if (layers.darkMatter.visible) {
    const darkMatter = world.query(Sprite, DarkMatter).select(R(Sprite));
    layers.darkMatter.count = darkMatter.length;
    darkMatter.eachTable(({ position, light, size, key }, { count, offset }) => {
      queue.writeBuffer(layers.darkMatter.columns.position, offset * 12, position, 0, count * 3);
      queue.writeBuffer(layers.darkMatter.columns.light, offset * 12, light, 0, count * 3);
      queue.writeBuffer(layers.darkMatter.columns.size, offset * 4, size, 0, count);
      queue.writeBuffer(layers.darkMatter.columns.detail, offset * 4, key, 0, count);
    });
  }
  world.set(Frame, { stale: false });
}
