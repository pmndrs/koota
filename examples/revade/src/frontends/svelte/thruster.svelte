<script lang="ts">
  import { T, useTask } from '@threlte/core';

  let time = 0;
  let scale = $state(1);

  useTask((delta) => {
    time += delta;
    scale = 0.8 + Math.sin(time * 10) * 0.2;
  });
</script>

<T.Group position.y={-1} rotation.z={3.14}>
  <T.Mesh scale.y={scale} position.y={-(1 - scale) / 2}>
    <T.ConeGeometry args={[0.3, 1, 8]} />
    <T.MeshBasicMaterial color="#ff4400" wireframe />
  </T.Mesh>
</T.Group>
