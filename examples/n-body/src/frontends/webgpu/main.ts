import { fpsActions } from '@examples/fps';
import { createDevtools } from 'koota/devtools';
import { bodyActions } from '../../bodies/actions';
import { createWorld } from '../../world';
import { attachPointer } from '../pointer';
import { mountControls } from './controls';
import { createRenderer } from './renderer';
import { renderFrame } from './schedule';
import { WebGPURenderer } from './traits';

async function main() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('WebGPU is unavailable in this browser.');
  const device = await adapter.requestDevice();
  const canvas = document.createElement('canvas');
  const maxBodies = 5000;
  const renderer = await createRenderer(canvas, device, maxBodies);
  const world = createWorld();
  world.add(WebGPURenderer(renderer));
  bodyActions(world).initialize();

  const app = document.getElementById('app')!;
  app.append(canvas);
  const detachPointer = attachPointer(world, canvas);
  mountControls(world, app, maxBodies);
  fpsActions(world).mount(app);
  if (import.meta.env.DEV) createDevtools(world);

  function frame(now: number) {
    renderFrame(world, now);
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
