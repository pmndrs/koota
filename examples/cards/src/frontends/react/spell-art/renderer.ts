import type { World } from 'koota';
import { SpellRenderer } from '../traits';
import shader from './spell.wgsl?raw';

export async function initializeSpellRenderer(world: World, signal: AbortSignal) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter || signal.aborted) return;
  const device = await adapter.requestDevice();
  const dispose = () => {
    if (world.get(SpellRenderer)?.device === device) world.remove(SpellRenderer);
    device.destroy();
  };
  try {
    if (signal.aborted) return;
    signal.addEventListener('abort', dispose, { once: true });
    const format = navigator.gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: shader });
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
    });
    if (signal.aborted) return;
    world.add(
      SpellRenderer({
        device,
        pipeline,
        format,
      })
    );
    await device.lost;
  } finally {
    signal.removeEventListener('abort', dispose);
    dispose();
  }
}
