import { useTexture } from '@react-three/drei';
import { createBlockTextures } from '../../blocks/materials';
import { TEXTURE_URLS } from '../../blocks/textures';

export function useBlockTextures() {
  return createBlockTextures(useTexture(TEXTURE_URLS));
}
