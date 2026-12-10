import type { World } from 'koota';
import { BodyBuffer } from '../../graphics/traits';
import { WebGPURenderer } from './traits';

export function uploadBodies(world: World) {
  const { device, matrices, colors } = world.get(WebGPURenderer)!;
  const buffer = world.get(BodyBuffer)!;
  device.queue.writeBuffer(matrices, 0, buffer.matrices, 0, buffer.count * 16);
  device.queue.writeBuffer(colors, 0, buffer.colors, 0, buffer.count * 3);
}

export function renderBodies(world: World) {
  const { device, context, pipeline, camera, targetView, targetFormat, matrices, colors } =
    world.get(WebGPURenderer)!;
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: targetView,
        resolveTarget: context.getCurrentTexture().createView({ format: targetFormat }),
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear',
        storeOp: 'discard',
      },
    ],
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, camera);
  pass.setVertexBuffer(0, matrices);
  pass.setVertexBuffer(1, colors);
  pass.draw(12 * 3, world.get(BodyBuffer)!.count);
  pass.end();
  device.queue.submit([encoder.finish()]);
}
