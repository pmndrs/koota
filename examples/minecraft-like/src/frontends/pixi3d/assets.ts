import { Assets, MIPMAP_MODES, SCALE_MODES, Texture } from 'pixi.js';
import { type glTFAsset, Model, type StandardMaterial } from 'pixi3d/pixi7';
import hammerUrl from '../../../assets/pixi3d/hammer.glb?url';
import pigUrl from '../../../assets/pixi3d/pig.glb?url';
import playerUrl from '../../../assets/pixi3d/player.glb?url';
import { drawGrassSide, TEXTURE_URLS, type TextureName } from '../blocks/textures';

export type Models = Record<'player' | 'pig' | 'hammer', glTFAsset>;
export type BlockTextures = Record<TextureName | 'grassSide', Texture>;

// Pixi3D reads plain glTF only, so its models are copies without meshopt compression.
export async function loadModels(): Promise<Models> {
  Assets.addBundle('models', { player: playerUrl, pig: pigUrl, hammer: hammerUrl });
  return Assets.loadBundle('models');
}

/** Creates a model that keeps the pixels of its textures sharp. */
export function createModel(asset: glTFAsset) {
  const model = Model.from(asset);
  for (const { material } of model.meshes) {
    const texture = (material as StandardMaterial).baseColorTexture!;
    texture.baseTexture.scaleMode = SCALE_MODES.NEAREST;
  }
  return model;
}

export async function loadBlockTextures(): Promise<BlockTextures> {
  Assets.addBundle('blocks', TEXTURE_URLS);
  const loaded: Record<TextureName, Texture> = await Assets.loadBundle('blocks');
  const imageOf = ({ baseTexture }: Texture) =>
    (baseTexture.resource as unknown as { source: ImageBitmap }).source;
  const grassSide = Texture.from(drawGrassSide(imageOf(loaded.grassTop), imageOf(loaded.dirt)));

  const textures = { ...loaded, grassSide };
  for (const { baseTexture } of Object.values(textures)) {
    baseTexture.scaleMode = SCALE_MODES.NEAREST;
    baseTexture.mipmap = MIPMAP_MODES.ON;
  }
  return textures;
}
