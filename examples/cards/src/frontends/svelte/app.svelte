<script lang="ts">
  import { provideWorld } from 'koota/svelte';
  import { onDestroy } from 'svelte';
  import { handActions } from '../../hands/actions';
  import { createWorld } from '../../world';
  import { initializeSpellRenderer } from '../react/spell-art/renderer';
  import Cards from './cards.svelte';

  const world = provideWorld(createWorld());
  handActions(world).initialize();

  const controller = new AbortController();
  initializeSpellRenderer(world, controller.signal).catch((error) => {
    if (!controller.signal.aborted) console.warn('Spell art is using its static rendering.', error);
  });

  onDestroy(() => {
    controller.abort();
    world.destroy();
  });
</script>

<Cards />
