import type { Entity } from 'koota';
import { useTrait, useWorld } from 'koota/react';
import { useCallback } from 'react';
import { cardSize } from '../../cards/size';
import { SpellRenderer, SpellSurface } from '../traits';
import type { spellAppearance } from '../spell-art/appearance';

function rgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

export function SpellArt({
  entity,
  appearance,
}: {
  entity: Entity;
  appearance: ReturnType<typeof spellAppearance>;
}) {
  const world = useWorld();
  const renderer = useTrait(world, SpellRenderer);
  const { pattern, base, light } = appearance;
  const attach = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas || !renderer) return;
      const context = canvas.getContext('webgpu');
      if (!context) return;
      const { device, pipeline, format } = renderer;
      context.configure({ device, format });
      const uniforms = new Float32Array([
        0,
        pattern,
        0,
        0,
        ...rgb(base),
        canvas.width / canvas.height,
        ...rgb(light),
        0,
      ]);
      const buffer = device.createBuffer({
        size: uniforms.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer } }],
      });
      entity.add(SpellSurface({ context, uniforms, buffer, group, painted: false }));
      return () => {
        if (entity.isAlive()) entity.remove(SpellSurface);
        buffer.destroy();
        context.unconfigure();
        canvas.removeAttribute('data-painted');
      };
    },
    [world, entity, renderer, pattern, base, light]
  );

  return (
    <canvas
      className="spell-art"
      aria-hidden="true"
      ref={attach}
      width={cardSize.width * 2}
      height={cardSize.height * 2}
    />
  );
}
