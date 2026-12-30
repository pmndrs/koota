<script lang="ts">
  import { createDevtools } from 'koota/devtools';
  import { provideWorld } from 'koota/svelte';
  import { onDestroy, onMount } from 'svelte';
  import { bodyActions } from '../../bodies/actions';
  import { createWorld } from '../../world';
  import NBody from './n-body.svelte';

  const world = provideWorld(createWorld());
  bodyActions(world).initialize();
  if (import.meta.env.DEV) onMount(() => createDevtools(world).unmount);
  onDestroy(() => world.destroy());
</script>

<NBody />
