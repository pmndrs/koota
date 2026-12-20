<script lang="ts">
  import { T } from '@threlte/core';
  import type { Entity } from 'koota';
  import { useTrait } from 'koota/svelte';
  import { BoxCollider } from '../../physics/traits';
  import { captureRef } from '../react/capture-ref';
  import { ColliderDebugRef } from '../react/traits';

  let { entity }: { entity: Entity } = $props();

  const box = useTrait(() => entity, BoxCollider);
</script>

{#if box.current && new URLSearchParams(location.search).has('debug')}
  <T.Mesh oncreate={captureRef(entity, ColliderDebugRef)} renderOrder={1}>
    <T.BoxGeometry args={box.current.size.toArray()} />
    <T.MeshBasicMaterial color="red" depthTest={false} transparent wireframe />
  </T.Mesh>
{/if}
