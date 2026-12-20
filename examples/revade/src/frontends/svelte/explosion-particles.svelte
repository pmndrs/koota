<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import type { Entity } from 'koota';
  import { useWorld } from 'koota/svelte';
  import { Explosion } from '../../combat/traits';

  let { entity }: { entity: Entity } = $props();
  const world = useWorld();

  const directions = $derived.by(() => {
    const count = entity.isAlive() ? (entity.get(Explosion)?.count ?? 0) : 0;
    const start = Math.random() * Math.PI * 2;
    return Array.from({ length: count }, (_, i) => {
      const angle = start + (i / count) * Math.PI * 2;
      return { x: Math.cos(angle), y: Math.sin(angle) };
    });
  });

  let age = $state(0);
  let scale = $state(1);

  useTask(() => {
    const explosion = entity.isAlive() && entity.get(Explosion);
    if (!explosion) return;
    age = explosion.age;
    scale = Math.max(0, 1 - explosion.age / explosion.duration);
  });
</script>

{#each directions as { x, y }}
  <T.Mesh position={[x * age * 40, y * age * 40, 0]} {scale}>
    <T.SphereGeometry args={[0.2, 8, 8]} />
    <T.MeshBasicMaterial color={[1, 0.5, 0]} opacity={scale} transparent />
  </T.Mesh>
{/each}
