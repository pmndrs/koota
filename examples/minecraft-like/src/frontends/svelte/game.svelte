<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import { interactivity } from '@threlte/extras';
  import { useQuery, useQueryFirst, useWorld } from 'koota/svelte';
  import { onMount } from 'svelte';
  import type { DirectionalLight } from 'three';
  import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
  import { output, vec4 } from 'three/tsl';
  import { Camera } from '../../camera/traits';
  import { Pig } from '../../pigs/traits';
  import { Player } from '../../player/traits';
  import { Ground } from '../../terrain/traits';
  import { Position, Rotation } from '../../transform';
  import { captureRef } from '../react/capture-ref';
  import { attachKeyboard, attachPointer, attachWheel } from '../react/input';
  import { renderFrame } from '../react/schedule';
  import Blocks from './blocks.svelte';
  import FirstPersonView from './first-person-view.svelte';
  import GroundView from './ground-view.svelte';
  import PigView from './pig-view.svelte';
  import PlayerView from './player-view.svelte';

  const world = useWorld();
  const players = useQuery(Player, Position);
  const pigs = useQuery(Pig, Position);
  const ground = useQueryFirst(Ground, Position);
  const cameras = useQuery(Camera, Position, Rotation);

  interactivity();
  onMount(() => attachKeyboard(world));
  onMount(() => attachPointer(world));
  onMount(() => attachWheel(world));

  // Runs before the tasks of the views below, which read what the frame wrote.
  useTask(() => renderFrame(world, performance.now()));

  const sky = new SkyMesh();
  sky.scale.setScalar(1000);
  sky.turbidity.value = 10;
  sky.rayleigh.value = 0.5;
  sky.sunPosition.value.set(100, 20, 100);
  sky.material.outputNode = vec4(output.rgb.pow(1 / 2.4), output.a);

  // A directional light needs one shadow pass where a point light needs six, which matters once a
  // world of blocks is casting. It follows the player so the shadow area covers wherever they are.
  let sun = $state.raw<DirectionalLight>();
  // Half-width of the square the sun casts shadows into, enough to cover a generated world.
  const shadowExtent = 72;

  useTask(() => {
    const center = players.current[0]?.get(Position);
    if (!sun || !center) return;

    // The sun sits at a fixed offset from the player.
    sun.position.copy(center).addScalar(100);
    sun.target.position.copy(center);
    sun.target.updateMatrixWorld();
  });
</script>

<T is={sky} />
<T.AmbientLight intensity={0.3 * Math.PI} />
<T.DirectionalLight
  bind:ref={sun}
  castShadow
  intensity={0.8 * Math.PI}
  position={[100, 100, 100]}
  shadow.mapSize={[2048, 2048]}
  shadow.camera.left={-shadowExtent}
  shadow.camera.right={shadowExtent}
  shadow.camera.top={shadowExtent}
  shadow.camera.bottom={-shadowExtent}
  shadow.camera.near={10}
  shadow.camera.far={400}
  shadow.bias={-0.0005}
/>

{#each players.current as player (player)}
  <PlayerView entity={player} />
{/each}

{#each pigs.current as pig (pig)}
  <PigView entity={pig} />
{/each}

{#if ground.current !== undefined}
  {#key ground.current}
    <GroundView entity={ground.current} />
  {/key}
{/if}

<Blocks />

{#each cameras.current as camera (camera)}
  <T.PerspectiveCamera makeDefault fov={70} oncreate={captureRef(camera)} />
{/each}

<FirstPersonView />
