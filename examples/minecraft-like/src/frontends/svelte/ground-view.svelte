<script lang="ts">
  import { T } from '@threlte/core';
  import { type IntersectionEvent, useTexture } from '@threlte/extras';
  import type { Entity } from 'koota';
  import { useActions, useWorld } from 'koota/svelte';
  import { RepeatWrapping } from 'three';
  import grassImg from '../../../assets/grass.jpg';
  import { itemActions } from '../../items/actions';
  import { captureRef } from '../capture-ref';

  let { entity }: { entity: Entity } = $props();
  const world = useWorld();

  const { interactWith } = useActions(itemActions);
  const grass = useTexture(grassImg);
  // Blocks share the loaded grass texture, so the ground tiles its own copy.
  const map = $derived.by(() => {
    if (!$grass) return;
    const copy = $grass.clone();
    copy.wrapS = copy.wrapT = RepeatWrapping;
    copy.repeat.set(240, 240);
    copy.needsUpdate = true;
    return copy;
  });

  function handlePointerDown(event: IntersectionEvent<PointerEvent>) {
    if (event.nativeEvent.button !== 0 || !event.face) return;

    event.stopPropagation();
    interactWith(entity, { point: event.point, normal: event.face.normal });
  }
</script>

{#if map}
  <T.Mesh
    receiveShadow
    rotation.x={-Math.PI / 2}
    oncreate={captureRef(world, entity)}
    onpointerdown={handlePointerDown}
  >
    <T.PlaneGeometry args={[1000, 1000]} />
    <T.MeshStandardMaterial {map} color="green" />
  </T.Mesh>
{/if}
