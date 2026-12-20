<script lang="ts">
  import type { Entity } from 'koota';
  import { useTrait, useWorld } from 'koota/svelte';
  import type { Attachment } from 'svelte/attachments';
  import { cardSize } from '../../cards/size';
  import type { spellAppearance } from '../react/spell-art/appearance';
  import { SpellRenderer, SpellSurface } from '../react/traits';

  let {
    entity,
    appearance,
  }: {
    entity: Entity;
    appearance: ReturnType<typeof spellAppearance>;
  } = $props();

  const world = useWorld();
  const renderer = useTrait(() => world, SpellRenderer);

  function rgb(hex: string) {
    const value = Number.parseInt(hex.slice(1), 16);
    return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
  }

  // Runs again when the renderer arrives or the appearance changes.
  const attach: Attachment<HTMLCanvasElement> = (canvas) => {
    if (!renderer.current) return;
    const context = canvas.getContext('webgpu');
    if (!context) return;
    const { device, pipeline, format } = renderer.current;
    const { pattern, base, light } = appearance;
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
  };
</script>

<canvas
  {@attach attach}
  class="spell-art"
  aria-hidden="true"
  width={cardSize.width * 2}
  height={cardSize.height * 2}
></canvas>
