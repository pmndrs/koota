import { Global, R, system } from 'koota';
import { visitBodies } from '../bodies';
import { WebGPURenderer } from './traits';

export const uploadBodies = system((world) => {
  const renderer = world.get(WebGPURenderer)!;
  const {
    device: { queue },
    positions,
    velocities,
    radii,
    maxBodies,
    maxRepulsors,
  } = renderer;
  renderer.bodyCount = 0;
  renderer.repulsorCount = 0;

  // Destination offsets are bytes. Source lengths count float32 elements.
  visitBodies(world, ({ columns: { position, velocity, radius }, count }, repulsor) => {
    const offset = repulsor ? maxBodies + renderer.repulsorCount : renderer.bodyCount;
    const available = repulsor
      ? maxRepulsors - renderer.repulsorCount
      : maxBodies - renderer.bodyCount;
    const rows = Math.min(count, available);
    if (rows === 0) return;
    queue.writeBuffer(positions, offset * 8, position, 0, rows * 2);
    queue.writeBuffer(radii, offset * 4, radius, 0, rows);
    if (repulsor) renderer.repulsorCount += rows;
    else {
      queue.writeBuffer(velocities, offset * 8, velocity, 0, rows * 2);
      renderer.bodyCount += rows;
    }
  });
});

export const renderBodies = system((world) => {
  world.query(R(Global(WebGPURenderer))).each((renderer) => {
    const {
      device,
      context,
      pipeline,
      camera,
      targetView,
      targetFormat,
      positions,
      velocities,
      radii,
      bodyCount,
      repulsorCount,
      maxBodies,
    } = renderer;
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
    pass.setVertexBuffer(0, positions);
    pass.setVertexBuffer(1, velocities);
    pass.setVertexBuffer(2, radii);
    pass.draw(12 * 3, bodyCount);
    if (repulsorCount) pass.draw(12 * 3, repulsorCount, 0, maxBodies);
    pass.end();
    device.queue.submit([encoder.finish()]);
  });
});
