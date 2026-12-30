<script lang="ts">
  import { fpsActions } from '@examples/fps';
  import { Canvas } from '@threlte/core/webgpu';
  import { createDevtools } from 'koota/devtools';
  import { provideWorld } from 'koota/svelte';
  import { onDestroy, onMount } from 'svelte';
  import { ACESFilmicToneMapping, PCFShadowMap } from 'three';
  import { createWorld } from '../../world';
  import DebugOverlay from './debug-overlay.svelte';
  import Game from './game.svelte';

  const world = provideWorld(createWorld());

  const fps = fpsActions(world);
  onMount(() => fps.mount(document.body));
  if (import.meta.env.DEV) onMount(() => createDevtools(world).unmount);
  onDestroy(() => {
    fps.unmount();
    world.destroy();
  });
</script>

<Canvas toneMapping={ACESFilmicToneMapping} shadows={PCFShadowMap}>
  <Game />
</Canvas>

{#if new URLSearchParams(location.search).has('debug')}
  <DebugOverlay />
{/if}
