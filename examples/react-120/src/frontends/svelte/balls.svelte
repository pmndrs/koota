<script lang="ts">
  import { fpsActions } from '@examples/fps';
  import { useActions, useQuery, useWorld } from 'koota/svelte';
  import { onMount } from 'svelte';
  import { Ball, Bounds, Position } from '../../balls/traits';
  import { inputActions } from '../../input/actions';
  import { renderFrame } from '../react/schedule';
  import BallView from './ball-view.svelte';

  const world = useWorld();
  const fps = useActions(fpsActions);
  const { cancel } = useActions(inputActions);
  const balls = useQuery(Ball, Position);

  onMount(() => {
    fps.mount(document.body);
    let frameId = requestAnimationFrame(function frame(now) {
      renderFrame(world, now);
      frameId = requestAnimationFrame(frame);
    });
    return () => {
      cancelAnimationFrame(frameId);
      fps.unmount();
      cancel();
    };
  });
</script>

<svelte:window
  onresize={() => world.set(Bounds, { width: window.innerWidth, height: window.innerHeight })}
  onblur={cancel}
/>

{#each balls.current as entity (entity)}
  <BallView {entity} />
{/each}
