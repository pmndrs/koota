<script lang="ts">
  import { T } from '@threlte/core';
  import { type IntersectionEvent, useTexture } from '@threlte/extras';
  import type { Entity } from 'koota';
  import { useActions, useWorld } from 'koota/svelte';
  import { itemActions } from '../../items/actions';
  import { Mining } from '../../items/traits';
  import { Player } from '../../player/traits';
  import { BlockBatch } from '../blocks/batch';
  import { createBlockTextures } from '../blocks/materials';
  import { TEXTURE_URLS } from '../blocks/textures';
  import { BlockInstances } from '../traits';

  type BlockEvent = IntersectionEvent<PointerEvent> & { block?: Entity };

  const world = useWorld();
  const { interactWith, stopMining } = useActions(itemActions);
  const loaded = useTexture(TEXTURE_URLS);
  const batch = $derived($loaded && new BlockBatch(createBlockTextures($loaded)));

  $effect(() => {
    if (!batch) return;
    const unsubscribe = batch.subscribe(world);
    world.add(BlockInstances(batch));
    return () => {
      world.remove(BlockInstances);
      unsubscribe();
    };
  });

  function handlePointerDown(event: BlockEvent) {
    if (event.nativeEvent.button !== 0 || !event.block || !event.face) return;

    event.stopPropagation();
    interactWith(event.block, { point: event.point, normal: event.face.normal });
  }

  // All blocks are one object to the pointer, so moving onto another block ends the swing loop
  // the same way leaving a block's own mesh would.
  function handlePointerMove(event: BlockEvent) {
    const mined = world.queryFirst(Player)?.targetFor(Mining);
    if (mined !== undefined && mined !== event.block) stopMining();
  }
</script>

{#if batch}
  <T
    is={batch.group}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerleave={stopMining}
  />
{/if}
