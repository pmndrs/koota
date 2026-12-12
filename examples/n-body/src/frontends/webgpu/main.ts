import { fpsActions } from '@examples/fps';
import { bodyActions } from '../../bodies/actions';
import { BodyBuffer } from '../../graphics/traits';
import { createWorld } from '../../world';
import { attachPointer } from '../pointer';
import { viewHeight } from '../viewport';
import { mountControls } from './controls';
import { createRenderer } from './renderer';
import { schedule } from './schedule';
import { WebGPURenderer } from './traits';

async function main() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('WebGPU is unavailable in this browser.');
  const device = await adapter.requestDevice();
  const canvas = document.createElement('canvas');
  const maxBodies = 5000;
  const capacity = maxBodies + 200;
  const renderer = await createRenderer(canvas, device, capacity);
  const world = createWorld();
  world.add(
    BodyBuffer({
      matrices: new Float32Array(capacity * 16),
      colors: new Float32Array(capacity * 3),
      count: 0,
    }),
    WebGPURenderer(renderer)
  );
  bodyActions(world).initialize();

  const app = document.getElementById('app')!;
  app.append(canvas);
  const detachPointer = attachPointer(world, canvas, viewHeight);
  mountControls(world, app, maxBodies);
  fpsActions(world).mount(app);

  function frame(now: number) {
    for (const system of schedule) system(world, now);
    frameId = requestAnimationFrame(frame);
  }

  let frameId = requestAnimationFrame(frame);
  await device.lost;
  cancelAnimationFrame(frameId);
  detachPointer();
  world.destroy();
  throw new Error('The WebGPU device was disconnected. Reload to try again.');
}

main().catch((error: Error) => {
  const link = document.createElement('a');
  link.href = '../';
  link.textContent = 'Open the Three.js version';
  const message = document.createElement('p');
  message.append(error.message, ' ', link);
  document.getElementById('app')!.replaceChildren(message);
});
