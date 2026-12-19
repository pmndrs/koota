import { R, system } from 'koota';
import { Rotation } from '../../../cards/traits';
import { ReducedMotion } from '../../../input/traits';
import { Time } from '../../../time/traits';
import { SpellRenderer, SpellSurface } from '../traits';

export const drawSpellArt = system((world) => {
  const renderer = world.get(SpellRenderer);
  if (!renderer) return;
  const { device, pipeline } = renderer;
  const reducedMotion = world.has(ReducedMotion);
  const seconds = world.get(Time)!.current / 1000;
  let encoder: GPUCommandEncoder | undefined;
  world.query(SpellSurface, R(Rotation)).each((surface, rotation) => {
    if (reducedMotion && surface.painted && surface.uniforms[0] === 0) return;
    surface.uniforms[0] = reducedMotion ? 0 : seconds;
    surface.uniforms[2] = reducedMotion ? 0 : rotation.y / 20;
    surface.uniforms[3] = reducedMotion ? 0 : -rotation.x / 20;
    device.queue.writeBuffer(surface.buffer, 0, surface.uniforms);

    encoder ??= device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: surface.context.getCurrentTexture().createView(),
          clearValue: [0, 0, 0, 1],
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, surface.group);
    pass.draw(3);
    pass.end();
    if (!surface.painted) {
      (surface.context.canvas as HTMLCanvasElement).dataset.painted = '';
      surface.painted = true;
    }
  });
  if (encoder) device.queue.submit([encoder.finish()]);
});
