import type { World } from 'koota';
import { updateTime } from '../../time/systems';
import { Pace } from '../../time/traits';
import { updateCamera } from './camera';
import { draw } from './renderer';
import { Brightness, OrbitCamera, Playback, WebGPURenderer } from './traits';

/** Starts a frame at a time in milliseconds. A long gap between frames counts as a tenth of a second. */
export function updateFrame(world: World, now: number) {
  updateTime(world, now, 0.1);
}

export function interpolateSprites(world: World) {
  const { seconds, speed } = world.get(Pace)!;
  const renderer = world.get(WebGPURenderer)!;
  renderer.elapsed = world.get(Playback)!.advance(
    seconds,
    speed,
    ({ layer, column, values }) => {
      renderer.device.queue.writeBuffer(renderer.layers[layer].columns[column], 0, values);
    },
    renderer.uploadVolume
  );
}

export function moveCamera(world: World) {
  const { canvas } = world.get(WebGPURenderer)!;
  updateCamera(world.get(OrbitCamera)!, world.get(Pace)!.seconds, canvas.width / canvas.height);
}

// Hold exposure while the halo cools so a brightening core can't dim the outskirts.
// Once stars form, let the camera adapt to the fading galaxy over about a second.
export function adaptExposure(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const brightness = world.get(Brightness)!.typical;
  const target = renderer.layers.stars.count > 0 && brightness > 0 ? 0.0027 / brightness : 0;
  const exposure = Math.min(Math.max(target, 1 / 0.6), 400);
  renderer.exposure *= (exposure / renderer.exposure) ** (1 - Math.exp(-world.get(Pace)!.seconds));
}

export function render(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const { speed, seconds } = world.get(Pace)!;
  // Disk orbits and stellar glints run in viewing seconds at every playback speed.
  if (speed > 0) renderer.viewTime += seconds;
  draw(renderer, world.get(OrbitCamera)!);
}
