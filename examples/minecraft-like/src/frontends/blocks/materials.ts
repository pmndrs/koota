import {
  CanvasTexture,
  DoubleSide,
  type Material,
  MeshStandardMaterial,
  NearestFilter,
  SRGBColorSpace,
  type Texture,
} from 'three';
import type { BlockKindName } from '../../blocks/kinds';
import { drawGrassSide, type TextureName } from './textures';

export type BlockTextures = Record<TextureName | 'grassSide', Texture>;

// Other views mutate the shared loader textures (the ground tiles its grass), so blocks use their
// own copies. Keyed by the loader's grass texture so the set is built once.
const textureSets = new WeakMap<Texture, BlockTextures>();
// One material per kind, shared by every block of that kind.
const materials = new Map<BlockKindName, Material | Material[]>();

function pixelate(texture: Texture) {
  texture.magFilter = NearestFilter;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createBlockTextures(loaded: Record<TextureName, Texture>): BlockTextures {
  let textures = textureSets.get(loaded.grassTop);
  if (!textures) {
    const copies = Object.fromEntries(
      (Object.keys(loaded) as TextureName[]).map((name) => [name, pixelate(loaded[name].clone())])
    ) as Record<TextureName, Texture>;

    const grass = copies.grassTop.image as HTMLImageElement;
    const dirt = copies.dirt.image as HTMLImageElement;
    textures = { ...copies, grassSide: pixelate(new CanvasTexture(drawGrassSide(grass, dirt))) };
    textureSets.set(loaded.grassTop, textures);
  }

  return textures;
}

// Box face order: +x, -x, +y, -y, +z, -z. Damage darkening comes from per-instance color.
function createMaterial(kind: BlockKindName, textures: BlockTextures): Material | Material[] {
  const standard = (
    map: Texture,
    extra: ConstructorParameters<typeof MeshStandardMaterial>[0] = {}
  ) => new MeshStandardMaterial({ map, ...extra });

  switch (kind) {
    case 'grass': {
      const side = standard(textures.grassSide);
      return [side, side, standard(textures.grassTop), standard(textures.dirt), side, side];
    }
    case 'log': {
      const side = standard(textures.logSide);
      const end = standard(textures.logTop);
      return [side, side, end, end, side, side];
    }
    case 'leaves':
      return standard(textures.leaves, { alphaTest: 0.5, side: DoubleSide });
    case 'water':
      return standard(textures.water, { transparent: true, opacity: 0.7, depthWrite: false });
    case 'dirt':
    case 'stone':
    case 'sand':
    case 'snow':
      return standard(textures[kind]);
  }
}

export function getBlockMaterial(kind: BlockKindName, textures: BlockTextures) {
  let material = materials.get(kind);
  if (!material) {
    material = createMaterial(kind, textures);
    materials.set(kind, material);
  }
  return material;
}
