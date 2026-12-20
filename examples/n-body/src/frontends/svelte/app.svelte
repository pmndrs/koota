<script lang="ts">
  import { provideWorld } from 'koota/svelte';
  import { onDestroy } from 'svelte';
  import { bodyActions } from '../../bodies/actions';
  import { createWorld } from '../../world';
  import NBody from './n-body.svelte';

  const world = provideWorld(createWorld());
  bodyActions(world).initialize();
  onDestroy(() => world.destroy());
</script>

<NBody />
