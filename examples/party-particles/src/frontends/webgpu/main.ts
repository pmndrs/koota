import { fpsActions } from '@examples/fps';
import { ParticleBuffer } from '../../graphics/traits';
import { particleActions } from '../../particles/actions';
import { createWorld } from '../../world';
import { mountControls } from '../controls';
import { floor } from '../viewport';
import { createRenderer } from './renderer';
import { schedule } from './schedule';
import { WebGPURenderer } from './traits';

async function main() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('WebGPU is unavailable in this browser.');
  const device = await adapter.requestDevice();
  const canvas = document.createElement('canvas');
  const renderer = await createRenderer(canvas, device);
  const world = createWorld({ floor });
  world.add(ParticleBuffer, WebGPURenderer(renderer));
  particleActions(world).initialize();

  const app = document.getElementById('app')!;
  app.append(canvas);
  mountControls(world, app);
  fpsActions(world).mount(app);

  function frame(now: number) {
    for (const system of schedule) system(world, now);
    frameId = requestAnimationFrame(frame);
  }

  let frameId = requestAnimationFrame(frame);
  await device.lost;
  cancelAnimationFrame(frameId);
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
