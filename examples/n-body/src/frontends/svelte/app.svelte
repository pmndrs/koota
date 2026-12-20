<script lang="ts">
  import { fpsActions } from '@examples/fps';
  import { Canvas } from '@threlte/core';
  import { provideWorld } from 'koota/svelte';
  import { onDestroy, onMount } from 'svelte';
  import { innerHeight, innerWidth } from 'svelte/reactivity/window';
  import { ACESFilmicToneMapping, WebGLRenderer } from 'three';
  import { bodyActions } from '../../bodies/actions';
  import { createWorld } from '../../world';
  import { getMaxPixelRatio } from '../viewport';
  import Bodies from './bodies.svelte';

  const world = provideWorld(createWorld());
  bodyActions(world).initialize();

  const fps = fpsActions(world);
  onMount(() => fps.mount(document.body));
  onDestroy(() => {
    fps.unmount();
    world.destroy();
  });

  const maxDpr = $derived(getMaxPixelRatio(innerWidth.current!, innerHeight.current!));
</script>

<Canvas
  toneMapping={ACESFilmicToneMapping}
  dpr={[Math.min(1, maxDpr), Math.min(2, maxDpr)]}
  createRenderer={(canvas) => new WebGLRenderer({ canvas, antialias: true, depth: false })}
>
  <Bodies />
</Canvas>
