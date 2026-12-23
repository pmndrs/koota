import { system } from 'koota';
import type { World } from 'koota';
import { updateTime } from '../../time/systems';
import { Pace } from '../../time/traits';
import { updateCamera } from './camera';
import { draw } from './renderer';
import { OrbitCamera, Playback, WebGPURenderer } from './traits';

/** Starts a frame at a time in milliseconds. A long gap between frames counts as a tenth of a second. */
export const updateFrame = system((world, now: number) => {
  updateTime(world, now, 0.1);
});

export const interpolateSprites = system((world) => {
  const { seconds, speed } = world.get(Pace)!;
  const renderer = world.get(WebGPURenderer)!;
  renderer.elapsed = world.get(Playback)!.advance(
    seconds,
    speed,
    ({ layer, column, values }) => {
      if (layer === 'stars' && column === 'state')
        renderer.nearbyStars = values.length - 3 * renderer.layers.stars.count;
      renderer.device.queue.writeBuffer(renderer.layers[layer].columns[column], 0, values);
    },
    renderer.uploadVolume,
    world.get(OrbitCamera)!.target
  );
});

export const moveCamera = system((world) => {
  const { canvas } = world.get(WebGPURenderer)!;
  updateCamera(world.get(OrbitCamera)!, world.get(Pace)!.seconds, canvas.width / canvas.height);
});

// Hold the opening exposure while the halo cools. Once stars form, allow
// a third of a stop less light in bright galaxies and adapt over about a second.
export const adaptExposure = system((world) => {
  const renderer = world.get(WebGPURenderer)!;
  const { brightness } = renderer;
  const target = renderer.layers.stars.count > 0 && brightness > 0 ? 0.0027 / brightness : 1 / 0.6;
  const exposure = Math.min(Math.max(target, 1 / 0.75), 400);
  renderer.exposure *= (exposure / renderer.exposure) ** (1 - Math.exp(-world.get(Pace)!.seconds));
});

export const render = system((world) => {
  const renderer = world.get(WebGPURenderer)!;
  const { speed, seconds } = world.get(Pace)!;
  // Stellar glints run in viewing seconds at every playback speed.
  if (speed > 0) renderer.viewTime += seconds;
  draw(renderer, world.get(OrbitCamera)!);
});
