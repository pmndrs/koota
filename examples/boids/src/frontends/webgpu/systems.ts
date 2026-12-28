import { Global, R, system } from 'koota';
import { Position, Velocity } from '../../boids/traits';
import { Time } from '../../time/traits';
import { createInstanceBuffers } from './renderer';
import { WebGPURenderer } from './traits';

export const uploadBoids = system((world) => {
  const renderer = world.get(WebGPURenderer)!;
  const boids = world.query(R(Position, Velocity));
  if (boids.length > renderer.buffers.capacity) {
    const { positions, velocities, colors, capacity } = renderer.buffers;
    positions.destroy();
    velocities.destroy();
    colors.destroy();
    renderer.buffers = createInstanceBuffers(renderer.device, Math.max(boids.length, capacity * 2));
  }

  const { queue } = renderer.device;
  const { positions, velocities } = renderer.buffers;
  renderer.count = boids.length;
  // Destination offsets are bytes. Source lengths count float32 elements.
  for (const { table, offset } of boids.tables()) {
    const [position, velocity] = table.columns;
    queue.writeBuffer(positions, offset * 12, position.value, 0, table.count * 3);
    queue.writeBuffer(velocities, offset * 12, velocity.value, 0, table.count * 3);
  }
});

export const renderBoids = system((world) => {
  world.query(R(Global(WebGPURenderer, Time))).each((renderer, { current }) => {
    const { device, context, targetView, targetFormat, depthView, buffers, count } = renderer;
    renderer.view[2] = current / 1000;
    device.queue.writeBuffer(renderer.uniforms, 0, renderer.view);

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: targetView,
          resolveTarget: context.getCurrentTexture().createView({ format: targetFormat }),
          loadOp: 'clear',
          storeOp: 'discard',
        },
      ],
      depthStencilAttachment: {
        view: depthView,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });
    pass.setPipeline(renderer.background);
    pass.setBindGroup(0, renderer.camera);
    pass.draw(3);
    if (count > 0) {
      pass.setPipeline(renderer.birds);
      pass.setIndexBuffer(renderer.indices, 'uint16');
      pass.setVertexBuffer(0, renderer.vertices);
      pass.setVertexBuffer(1, buffers.positions);
      pass.setVertexBuffer(2, buffers.velocities);
      pass.setVertexBuffer(3, buffers.colors);
      pass.drawIndexed(renderer.indexCount, count);
    }
    pass.end();
    device.queue.submit([encoder.finish()]);
  });
});
