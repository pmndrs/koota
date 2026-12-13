import { R, type World } from 'koota';
import { DarkMatter } from '../../dark-matter/traits';
import { Gas } from '../../gas/traits';
import { Star } from '../../stars/traits';
import { updateTime } from '../../time/systems';
import { Pace } from '../../time/traits';
import { updateCamera } from './camera';
import { draw } from './renderer';
import { shadeDarkMatter, shadeLuminous } from './sprites';
import { Brightness, Frame, OrbitCamera, Sprite, WebGPURenderer } from './traits';

/** Starts a frame at a time in milliseconds. A long gap between frames counts as a tenth of a second. */
export function updateFrame(world: World, now: number) {
  updateTime(world, now, 0.1);
}

export function moveCamera(world: World) {
  const { canvas } = world.get(WebGPURenderer)!;
  updateCamera(world.get(OrbitCamera)!, world.get(Pace)!.seconds, canvas.width / canvas.height);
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
  renderer.exposure *= (exposure / renderer.exposure) ** (1 - Math.exp(-world.get(Pace)!.seconds));
}

export function render(world: World) {
  draw(world.get(WebGPURenderer)!, world.get(OrbitCamera)!);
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
