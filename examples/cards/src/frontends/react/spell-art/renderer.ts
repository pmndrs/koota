import type { World } from 'koota';
import { SpellRenderer } from '../traits';
import shader from './spell.wgsl?raw';

export async function initializeSpellRenderer(world: World) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) return;
  const device = await adapter.requestDevice();
  try {
    const format = navigator.gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: shader });
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
    });
    world.add(
      SpellRenderer({
        device,
        pipeline,
        format,
      })
    );
    await device.lost;
    world.remove(SpellRenderer);
  } finally {
    device.destroy();
  }
}
