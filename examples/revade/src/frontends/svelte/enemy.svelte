<script lang="ts">
  import { T, useTask } from '@threlte/core';

  let progress = $state(0);

  useTask((delta) => {
    progress = Math.min(progress + delta * 2, 1);
  });
</script>

<T.Mesh scale={1 - (1 - progress) ** 3}>
  <T.DodecahedronGeometry />
  <T.MeshBasicMaterial color="white" wireframe />
</T.Mesh>
