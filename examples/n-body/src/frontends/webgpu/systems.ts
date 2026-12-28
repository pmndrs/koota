import { Global, Not, R, system } from 'koota';
import { Circle, Position, Velocity } from '../../bodies/traits';
import { Repulse } from '../../repulsors/traits';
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
  const bodies = world.query(R(Position, Velocity, Circle), Not(Repulse));
  const repulsors = world.query(R(Position, Circle, Repulse));
  renderer.bodyCount = Math.min(bodies.length, maxBodies);
  renderer.repulsorCount = Math.min(repulsors.length, maxRepulsors);

  // Destination offsets are bytes. Source lengths count float32 elements.
  for (const { table, offset } of bodies.tables()) {
    const [position, velocity, circle] = table.columns;
    const rows = Math.min(table.count, maxBodies - offset);
    if (rows <= 0) continue;
    queue.writeBuffer(positions, offset * 8, position.xy, 0, rows * 2);
    queue.writeBuffer(velocities, offset * 8, velocity.xy, 0, rows * 2);
    queue.writeBuffer(radii, offset * 4, circle.radius, 0, rows);
  }

  for (const { table, offset } of repulsors.tables()) {
    const [position, circle] = table.columns;
    const rows = Math.min(table.count, maxRepulsors - offset);
    if (rows <= 0) continue;
    queue.writeBuffer(positions, (maxBodies + offset) * 8, position.xy, 0, rows * 2);
    queue.writeBuffer(radii, (maxBodies + offset) * 4, circle.radius, 0, rows);
  }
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
