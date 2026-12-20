<script lang="ts">
  import { T, useTask, useThrelte } from '@threlte/core';
  import { useActions, useWorld } from 'koota/svelte';
  import { onMount } from 'svelte';
  import { BODY_COUNT, MAX_RADIUS } from '../../bodies/config';
  import { attachPointer } from '../pointer';
  import { renderFrame } from '../react/schedule';
  import { meshActions } from '../three/actions';

  const frustumSize = 7000;
  const world = useWorld();
  const { setMesh } = useActions(meshActions);
  const { canvas, size } = useThrelte();

  onMount(() => attachPointer(world, canvas, frustumSize));

  // Threlte draws the scene after its tasks.
  useTask(() => renderFrame(world, performance.now()));
</script>

<T.OrthographicCamera
  makeDefault
  near={0.1}
  far={500}
  position.z={100}
  zoom={size.current.height / frustumSize}
/>

<T.InstancedMesh
  args={[undefined, undefined, BODY_COUNT + 500]}
  oncreate={(mesh) => {
    setMesh(mesh);
    return () => setMesh(null);
  }}
>
  <T.CircleGeometry args={[MAX_RADIUS / 1.5, 12]} />
  <T.MeshBasicMaterial />
</T.InstancedMesh>
