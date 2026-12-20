<script lang="ts">
  import { provideWorld } from 'koota/svelte';
  import { onDestroy } from 'svelte';
  import { ballActions } from '../../balls/actions';
  import { createWorld } from '../../world';
  import Balls from './balls.svelte';

  const world = provideWorld(createWorld({ width: window.innerWidth, height: window.innerHeight }));
  ballActions(world).initialize();
  onDestroy(() => world.destroy());
</script>

<Balls />
