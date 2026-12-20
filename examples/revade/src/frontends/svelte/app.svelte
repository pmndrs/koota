<script lang="ts">
  import { fpsActions } from '@examples/fps';
  import { Canvas } from '@threlte/core';
  import { provideWorld } from 'koota/svelte';
  import { onDestroy, onMount } from 'svelte';
  import { ACESFilmicToneMapping } from 'three';
  import { playerActions } from '../../player/actions';
  import { createWorld } from '../../world';
  import Revade from './revade.svelte';

  const world = provideWorld(createWorld());
  playerActions(world).spawn();

  const fps = fpsActions(world);
  onMount(() => fps.mount(document.body));
  onDestroy(() => {
    fps.unmount();
    world.destroy();
  });
</script>

<Canvas toneMapping={ACESFilmicToneMapping}>
  <Revade />
</Canvas>
