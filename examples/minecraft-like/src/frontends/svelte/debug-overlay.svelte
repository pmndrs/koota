<script lang="ts">
  import { useTrait, useWorld } from 'koota/svelte';
  import { Controls } from '../../input/traits';
  import { Time } from '../../time/traits';

  const world = useWorld();
  const time = useTrait(() => world, Time);
  const controls = useTrait(() => world, Controls);
</script>

<div>
  {#if time.current}
    <p>Current Time: {(time.current.current / 1000).toFixed(2)} s</p>
    <p>Delta Time: {(time.current.delta * 1000).toFixed(4)} ms</p>
  {/if}
  {#if controls.current}
    <p>Move: {controls.current.x.toFixed(2)}, {controls.current.y.toFixed(2)}</p>
    <p>Jump: {controls.current.jump ? 'yes' : 'no'}</p>
  {/if}
</div>

<style>
  div {
    position: absolute;
    top: 0;
    right: 0;
    color: white;
  }

  p {
    margin: 0;
  }
</style>
