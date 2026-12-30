<script lang="ts">
  import { createDevtools } from 'koota/devtools';
  import { provideWorld } from 'koota/svelte';
  import { onDestroy, onMount } from 'svelte';
  import { ballActions } from '../../balls/actions';
  import { createWorld } from '../../world';
  import Balls from './balls.svelte';

  const world = provideWorld(createWorld({ width: window.innerWidth, height: window.innerHeight }));
  ballActions(world).initialize();
  if (import.meta.env.DEV) onMount(() => createDevtools(world).unmount);
  onDestroy(() => world.destroy());
</script>

<Balls />
