<script lang="ts">
  import { T } from '@threlte/core';
  import type { Entity } from 'koota';
  import { useTrait, useWorld } from 'koota/svelte';
  import { BoxCollider } from '../../physics/traits';
  import { captureRef } from '../capture-ref';
  import { ColliderDebugRef } from '../traits';

  let { entity }: { entity: Entity } = $props();
  const world = useWorld();

  const box = useTrait(() => entity, BoxCollider);
</script>

{#if box.current && new URLSearchParams(location.search).has('debug')}
  <T.Mesh oncreate={captureRef(world, entity, ColliderDebugRef)} renderOrder={1}>
    <T.BoxGeometry args={box.current.size.toArray()} />
    <T.MeshBasicMaterial color="red" depthTest={false} transparent wireframe />
  </T.Mesh>
{/if}
