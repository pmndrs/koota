<script lang="ts">
  import { fpsActions } from '@examples/fps';
  import { useActions, useQueryFirst, useTrait, useWorld } from 'koota/svelte';
  import { onMount } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { innerHeight, innerWidth } from 'svelte/reactivity/window';
  import { Hand, OrderedCards } from '../../hands/traits';
  import { ReducedMotion, Viewport } from '../../input/traits';
  import { attachHandInput } from '../react/hand-input';
  import { renderFrame } from '../react/schedule';
  import CardView from './card-view.svelte';

  const world = useWorld();
  const fps = useActions(fpsActions);
  const hand = useQueryFirst(Hand, OrderedCards);
  // Membership and order changes publish a new ordered snapshot.
  const cards = useTrait(() => hand.current, OrderedCards);

  $effect(() => {
    world.set(Viewport, { width: innerWidth.current!, height: innerHeight.current! });
  });

  $effect(() => {
    if (prefersReducedMotion.current) world.add(ReducedMotion);
    else world.remove(ReducedMotion);
  });

  onMount(() => {
    fps.mount(document.body);
    let frameId = requestAnimationFrame(function frame(now) {
      renderFrame(world, now);
      frameId = requestAnimationFrame(frame);
    });
    return () => {
      cancelAnimationFrame(frameId);
      fps.unmount();
    };
  });
</script>

<main
  {@attach (table) => attachHandInput(world, table)}
  class="spell-table"
  aria-label="Hand of spell cards"
>
  {#each cards.current as card (card)}
    <CardView entity={card} />
  {/each}
</main>
