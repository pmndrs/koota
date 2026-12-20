<!--
  Renders the held item the way Minecraft does: in a second pass on top of the world with its
  own fixed 70° camera, so it never clips into blocks and keeps the same size at any world FOV.
-->
<script lang="ts">
  import { T } from '@threlte/core';
  import { HUD } from '@threlte/extras';
  import { useQueryFirst, useWorld } from 'koota/svelte';
  import { Camera, Follows, IsFirstPerson } from '../../camera/traits';
  import { Player } from '../../player/traits';
  import HeldItem from './held-item.svelte';

  const world = useWorld();
  const camera = useQueryFirst(Camera, IsFirstPerson, Follows('*'));
  const player = $derived(camera.current?.targetFor(Follows));
</script>

{#if player?.has(Player)}
  <HUD>
    <T.PerspectiveCamera makeDefault fov={70} near={0.05} far={10} />
    <T.AmbientLight intensity={0.4 * Math.PI} />
    <!-- Minecraft's two level diffuse lights. -->
    <T.DirectionalLight intensity={0.45 * Math.PI} position={[0.2, 1, -0.7]} />
    <T.DirectionalLight intensity={0.45 * Math.PI} position={[-0.2, 1, 0.7]} />
    <HeldItem entity={player} />
  </HUD>
{/if}
