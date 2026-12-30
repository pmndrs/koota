<script lang="ts">
  import { T, useTask, useThrelte } from '@threlte/core';
  import { useActions, useWorld } from 'koota/svelte';
  import { onMount } from 'svelte';
  import { BODY_COUNT } from '../../bodies/config';
  import { attachPointer } from '../pointer';
  import { meshActions } from '../three/actions';
  import { viewHeight } from '../viewport';
  import { renderFrame } from './schedule';

  const world = useWorld();
  const { setMesh } = useActions(meshActions);
  const { canvas, size } = useThrelte();

  onMount(() => attachPointer(world, canvas));

  useTask(() => renderFrame(world, performance.now()));
</script>

<T.OrthographicCamera
  makeDefault
  near={0.1}
  far={500}
  position.z={100}
  zoom={size.current.height / viewHeight}
/>

<T.InstancedMesh
  args={[undefined, undefined, BODY_COUNT + 200]}
  oncreate={(mesh) => {
    setMesh(mesh);
    return () => setMesh(null);
  }}
>
  <T.CircleGeometry args={[1, 12]} />
  <T.MeshBasicMaterial />
</T.InstancedMesh>
