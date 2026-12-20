<!--
  Adapted from Minecraft Diamond Axe by Blender3D, licensed CC BY 4.0
  https://sketchfab.com/models/0d62f4d3676545c88ec8523213c055dd
-->
<script lang="ts">
  import { T } from '@threlte/core';
  import { useGltf, useMeshopt } from '@threlte/extras';
  import { Mesh } from 'three';
  import hammerUrl from '../../../assets/hammer.glb?url';

  const gltf = useGltf(hammerUrl, { meshoptDecoder: useMeshopt() });
  // The loaded scene is shared, so each hand gets its own copy of the object tree.
  const model = $derived.by(() => {
    if (!$gltf) return;
    const copy = $gltf.scene.clone();
    copy.traverse((object) => {
      if (object instanceof Mesh) object.castShadow = true;
    });
    return copy;
  });
</script>

{#if model}
  <T is={model} />
{/if}
