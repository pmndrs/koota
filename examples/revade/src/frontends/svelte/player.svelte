<script lang="ts">
  import { T } from '@threlte/core';
  import type { Entity } from 'koota';
  import { useHas, useTrait, useWorld } from 'koota/svelte';
  import { IsShieldVisible } from '../../combat/traits';
  import { Controls } from '../../input/traits';
  import Thruster from './thruster.svelte';

  let { entity }: { entity: Entity } = $props();

  const world = useWorld();
  const controls = useTrait(() => world, Controls);
  const shield = useHas(() => entity, IsShieldVisible);
</script>

<T.Mesh>
  <T.BoxGeometry />
  <T.MeshBasicMaterial color="orange" wireframe />
</T.Mesh>

{#if controls.current && (controls.current.x !== 0 || controls.current.y !== 0)}
  <Thruster />
{/if}

{#if shield.current}
  <T.Mesh>
    <T.SphereGeometry args={[1.1, 8, 8]} />
    <T.MeshBasicMaterial color="blue" wireframe />
  </T.Mesh>
{/if}
