import { Global, Index, Not, R, system } from 'koota';
import { Circle, Position, Velocity } from '../../bodies/traits';
import { Repulsor } from '../../repulsors/traits';
import { WebGPURenderer } from './traits';

/** Packs one instance per body into a buffer. Repulsors come last, so they draw on top. */
export const uploadBodies = system((world) => {
  const renderer = world.get(WebGPURenderer)!;
  const { device, instances, data } = renderer;

  const bodies = world.query(R(Position, Velocity, Circle), Not(Repulsor), Index);
  bodies.each((position, velocity, circle, index) => {
    // Faster bodies are brighter.
    const intensity = Math.min(Math.hypot(velocity.x, velocity.y) / 800, 1);
    const i = index * 6;
    data[i] = position.x;
    data[i + 1] = position.y;
    data[i + 2] = circle.radius;
    data[i + 3] = Math.max(0, intensity - 0.2) / 0.8;
    data[i + 4] = Math.max(0, intensity - 0.7) / 0.3;
    data[i + 5] = 0.4 + intensity * 0.6;
  });

  const repulsors = world.query(R(Position, Circle), Index, Repulsor);
  repulsors.each((position, circle, index) => {
    const i = (bodies.length + index) * 6;
    data[i] = position.x;
    data[i + 1] = position.y;
    data[i + 2] = circle.radius;
    data[i + 3] = 1;
    data[i + 4] = 0;
    data[i + 5] = 0;
  });

  renderer.count = Math.min(bodies.length + repulsors.length, data.length / 6);
  device.queue.writeBuffer(instances, 0, data, 0, renderer.count * 6);
});

export const renderBodies = system((world) => {
  world.query(R(Global(WebGPURenderer))).each((renderer) => {
    const { device, context, pipeline, camera, targetView, targetFormat, instances, count } =
      renderer;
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
    pass.setVertexBuffer(0, instances);
    pass.draw(12 * 3, count);
    pass.end();
    device.queue.submit([encoder.finish()]);
  });
});
