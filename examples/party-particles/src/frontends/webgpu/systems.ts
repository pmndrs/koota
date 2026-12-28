import { Global, R, system } from 'koota';
import { Color, ParticleCycle, Position, Size } from '../../particles/traits';
import { createVertexBuffers } from './renderer';
import { WebGPURenderer } from './traits';

export const uploadParticles = system((world) => {
  const renderer = world.get(WebGPURenderer)!;
  const { limit } = world.get(ParticleCycle)!;
  if (renderer.buffers.capacity !== limit) {
    renderer.buffers.positions.destroy();
    renderer.buffers.sizes.destroy();
    renderer.buffers.colors.destroy();
    renderer.buffers = createVertexBuffers(renderer.device, limit);
  }
  const { queue } = renderer.device;
  const { positions, sizes, colors } = renderer.buffers;
  const particles = world.query(R(Position, Size, Color));
  renderer.count = particles.length;

  // Each column is already in its buffer's layout. Destination offsets are bytes and source
  // lengths count elements.
  for (const { table, offset } of particles.tables()) {
    const [position, size, color] = table.columns;
    queue.writeBuffer(positions, offset * 12, position.value, 0, table.count * 3);
    queue.writeBuffer(sizes, offset * 4, size.value, 0, table.count);
    queue.writeBuffer(colors, offset * 4, color.rgba, 0, table.count * 4);
  }
});

export const renderParticles = system((world) => {
  world
    .query(R(Global(WebGPURenderer)))
    .each(({ device, context, pipeline, camera, depthView, buffers, count }) => {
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
      pass.setVertexBuffer(0, buffers.positions);
      pass.setVertexBuffer(1, buffers.sizes);
      pass.setVertexBuffer(2, buffers.colors);
      if (count > 0) pass.draw(4, count);
      pass.end();
      device.queue.submit([encoder.finish()]);
    });
});
