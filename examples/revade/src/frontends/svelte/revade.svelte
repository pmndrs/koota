<!-- Based on Hendrik Mans's Miniplex demo: https://github.com/hmans/miniplex/tree/main/apps/demo -->
<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import { useQuery, useQueryFirst, useWorld } from 'koota/svelte';
  import { onMount } from 'svelte';
  import { Bullet } from '../../bullets/traits';
  import { Explosion } from '../../combat/traits';
  import { IsEnemy } from '../../enemies/traits';
  import { Transform } from '../../motion/traits';
  import { IsPlayer } from '../../player/traits';
  import { updateTime } from '../../time/systems';
  import { attachKeyboard } from '../react/keyboard';
  import { renderFrame } from '../react/schedule';
  import Enemy from './enemy.svelte';
  import EntityGroup from './entity-group.svelte';
  import ExplosionParticles from './explosion-particles.svelte';
  import Player from './player.svelte';

  const world = useWorld();
  const player = useQueryFirst(IsPlayer, Transform);
  const enemies = useQuery(IsEnemy, Transform);
  const bullets = useQuery(Bullet, Transform);
  const explosions = useQuery(Explosion, Transform);

  // Start from the current tick when the tab becomes visible again.
  function resume() {
    if (!document.hidden) updateTime(world, performance.now());
  }

  onMount(() => {
    resume();
    return attachKeyboard(world, window);
  });

  useTask(() => {
    if (!document.hidden) renderFrame(world, performance.now());
  });
</script>

<svelte:document onvisibilitychange={resume} />

<T.PerspectiveCamera makeDefault position.z={50} fov={50} far={2000} />
<T.Color attach="background" args={['#111']} />
<T.AmbientLight intensity={0.2} />
<T.DirectionalLight position={[10, 10, 10]} intensity={0.4} />

{#if player.current !== undefined}
  <EntityGroup entity={player.current}>
    <Player entity={player.current} />
  </EntityGroup>
{/if}

{#each enemies.current as enemy (enemy)}
  <EntityGroup entity={enemy}>
    <Enemy />
  </EntityGroup>
{/each}

{#each bullets.current as bullet (bullet)}
  <EntityGroup entity={bullet}>
    <T.Mesh scale={0.2}>
      <T.SphereGeometry />
      <T.MeshBasicMaterial color="red" wireframe />
    </T.Mesh>
  </EntityGroup>
{/each}

{#each explosions.current as explosion (explosion)}
  <EntityGroup entity={explosion}>
    <ExplosionParticles entity={explosion} />
  </EntityGroup>
{/each}
