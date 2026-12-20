import { useTexture } from '@react-three/drei';
import { createBlockTextures, TEXTURE_URLS } from '../../blocks/materials';

export function useBlockTextures() {
  return createBlockTextures(useTexture(TEXTURE_URLS));
}
