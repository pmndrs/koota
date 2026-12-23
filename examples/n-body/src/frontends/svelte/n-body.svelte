<script lang="ts">
  import { fpsActions } from '@examples/fps';
  import { Canvas } from '@threlte/core';
  import { useActions } from 'koota/svelte';
  import { onMount } from 'svelte';
  import { innerHeight, innerWidth } from 'svelte/reactivity/window';
  import { ACESFilmicToneMapping, WebGLRenderer } from 'three';
  import { getMaxPixelRatio } from '../viewport';
  import Bodies from './bodies.svelte';

  const fps = useActions(fpsActions);
  const maxDpr = $derived(getMaxPixelRatio(innerWidth.current!, innerHeight.current!));

  onMount(() => {
    fps.mount(document.body);
    return () => fps.unmount();
  });
</script>

<Canvas
  toneMapping={ACESFilmicToneMapping}
  dpr={[Math.min(1, maxDpr), Math.min(2, maxDpr)]}
  createRenderer={(canvas) => new WebGLRenderer({ canvas, antialias: true, depth: false })}
>
  <Bodies />
</Canvas>
