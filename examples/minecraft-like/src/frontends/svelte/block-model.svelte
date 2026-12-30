<script lang="ts">
  import { T } from '@threlte/core';
  import { useTexture } from '@threlte/extras';
  import { createBlockTextures, getBlockMaterial } from '../blocks/materials';
  import { TEXTURE_URLS } from '../blocks/textures';

  const loaded = useTexture(TEXTURE_URLS);
</script>

<!-- The block that gets placed is dirt, so that is what shows in hand. -->
{#if $loaded}
  <T.Mesh material={getBlockMaterial('dirt', createBlockTextures($loaded))} castShadow>
    <T.BoxGeometry />
  </T.Mesh>
{/if}
