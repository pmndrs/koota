<!-- Picks the model for an item's kind, posed for the view it is shown in. -->
<script lang="ts">
  import { T } from '@threlte/core';
  import type { Entity } from 'koota';
  import { useTrait } from 'koota/svelte';
  import { MathUtils } from 'three';
  import { Item } from '../../items/traits';
  import BlockModel from './block-model.svelte';
  import Hammer from './hammer.svelte';

  let { item, display }: { item: Entity; display: 'firstPerson' | 'thirdPerson' } = $props();

  const held = useTrait(() => item, Item);
  const deg = MathUtils.DEG2RAD;
</script>

{#if held.current?.kind === 'hammer' && display === 'firstPerson'}
  <!-- Minecraft's `firstperson_righthand` display: a handheld item lies along the hand. -->
  <T.Group
    position={[1.13 / 16, 3.2 / 16, 1.13 / 16]}
    rotation={[0, -90 * deg, 25 * deg]}
    scale={0.68}
  >
    <!--
      Fits the hammer into Minecraft's item space, a unit cube centered on the origin where a
      handheld sprite would lie in the XY plane. The hammer runs along the sprite's bottom-left to
      top-right diagonal, the way a pickaxe does, so Minecraft's hand transforms hold it correctly.
    -->
    <T.Group position={[-0.37, -0.37, 0]} rotation.z={-Math.PI / 4} scale={1.3}>
      <Hammer />
    </T.Group>
  </T.Group>
{:else if held.current?.kind === 'hammer'}
  <!-- Hangs from the third-person character's right arm joint. -->
  <T.Group position={[0, -0.66, -0.04]} rotation={[-2.35, 0, -0.2]} scale={1.25}>
    <T.Group rotation={[0, Math.PI / 1.8, -0.3]} scale={0.5}>
      <Hammer />
    </T.Group>
  </T.Group>
{:else if held.current?.kind === 'block' && display === 'firstPerson'}
  <!-- A block sits in the hand corner-first. It is a unit cube, Minecraft's block model space. -->
  <T.Group rotation.y={45 * deg} scale={0.4}>
    <BlockModel />
  </T.Group>
{:else if held.current?.kind === 'block'}
  <!--
    Hangs from the right arm joint, tilted forward the way Minecraft's `thirdperson_righthand`
    block display is.
  -->
  <T.Group position={[0, -0.7, -0.1]} rotation={[75 * deg, 45 * deg, 0]} scale={0.375}>
    <BlockModel />
  </T.Group>
{/if}
