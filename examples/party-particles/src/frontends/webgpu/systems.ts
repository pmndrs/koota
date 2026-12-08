import type { World } from 'koota';
import { ParticleBuffer } from '../../graphics/traits';
import { createVertexBuffers } from './renderer';
import { WebGPURenderer } from './traits';

export function uploadParticles(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const { positionSize, color, count } = world.get(ParticleBuffer)!;
  const capacity = positionSize.length / 4;
  if (renderer.buffers.capacity !== capacity) {
    renderer.buffers.vertices.destroy();
    renderer.buffers.colors.destroy();
    renderer.buffers = createVertexBuffers(renderer.device, capacity);
  }
  renderer.device.queue.writeBuffer(renderer.buffers.vertices, 0, positionSize, 0, count * 4);
  renderer.device.queue.writeBuffer(renderer.buffers.colors, 0, color, 0, count * 4);
}

export function renderParticles(world: World) {
  const { device, context, pipeline, camera, depthView, buffers } = world.get(WebGPURenderer)!;
  const { count } = world.get(ParticleBuffer)!;
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      },
    ],
    depthStencilAttachment: {
      view: depthView,
      depthClearValue: 1,
      depthLoadOp: 'clear',
      depthStoreOp: 'discard',
    },
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, camera);
  pass.setVertexBuffer(0, buffers.vertices);
  pass.setVertexBuffer(1, buffers.colors);
  if (count > 0) pass.draw(4, count);
  pass.end();
  device.queue.submit([encoder.finish()]);
}
