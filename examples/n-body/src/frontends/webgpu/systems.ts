import { Not, R, type World } from 'koota';
import { Circle, Position, Velocity } from '../../bodies/traits';
import { Repulse } from '../../repulsors/traits';
import { WebGPURenderer } from './traits';

export function uploadBodies(world: World) {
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
  world.defer(() => {
    for (const [position, velocity, circle, { offset, count }] of bodies.tables()) {
      const rows = Math.min(count, maxBodies - offset);
      if (rows <= 0) continue;
      queue.writeBuffer(positions, offset * 8, position.xy, 0, rows * 2);
      queue.writeBuffer(velocities, offset * 8, velocity.xy, 0, rows * 2);
      queue.writeBuffer(radii, offset * 4, circle.radius, 0, rows);
    }

    for (const [position, circle, , { offset, count }] of repulsors.tables()) {
      const rows = Math.min(count, maxRepulsors - offset);
      if (rows <= 0) continue;
      queue.writeBuffer(positions, (maxBodies + offset) * 8, position.xy, 0, rows * 2);
      queue.writeBuffer(radii, (maxBodies + offset) * 4, circle.radius, 0, rows);
    }
  });
}

export function renderBodies(world: World) {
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
  } = world.get(WebGPURenderer)!;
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
}
