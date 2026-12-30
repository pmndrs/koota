import { Application, type IRenderer, type Renderer, WRAP_MODES } from 'pixi.js';
import {
  Camera,
  Color,
  LightingEnvironment,
  Mesh3D,
  ShadowCastingLight,
  ShadowQuality,
  type StandardPipeline,
  TextureTransform,
} from 'pixi3d/pixi7';
import { Vector3 } from 'three';
import type { BlockTextures } from './assets';
import { createBlocks, createMaterial } from './blocks/meshes';
import { BlockShadowPass } from './blocks/material';
import { createHand, HandRenderPass } from './items/hand';
import { createAmbientLight, createDirectionalLight } from './lighting';
import { createSky } from './sky';

export function createScene(root: HTMLElement, textures: BlockTextures) {
  const app = new Application<HTMLCanvasElement>({
    antialias: true,
    autoDensity: true,
    powerPreference: 'high-performance',
    resizeTo: root,
    resolution: Math.min(window.devicePixelRatio, 2),
  });
  app.view.style.display = 'block';
  root.append(app.view);
  const renderer = app.renderer as IRenderer as Renderer;
  Camera.main.fieldOfView = 70;

  const sun = createDirectionalLight(new Vector3(1, 1, 1), 0.8);
  LightingEnvironment.main.lights.push(sun);
  LightingEnvironment.main.imageBasedLighting = createAmbientLight(0.3);

  // The shadow map covers a square around the sun, which follows the player.
  const shadow = new ShadowCastingLight(renderer, sun, {
    shadowTextureSize: 2048,
    quality: ShadowQuality.high,
  });
  shadow.softness = 1;
  shadow.followCamera = false;
  shadow.shadowArea = 96;

  // The shadow pass blurs the map it draws, so blocks join before it. The hand goes over everything.
  const pipeline = renderer.plugins.pipeline as StandardPipeline;
  pipeline.renderPasses = [
    new BlockShadowPass(shadow),
    pipeline.shadowPass,
    pipeline.materialPass,
    new HandRenderPass(renderer),
  ];

  const blocks = createBlocks(textures, shadow);
  const hand = createHand(renderer);
  app.stage.addChild(createSky(new Vector3(1, 0.2, 1)), createGround(), blocks.object, hand.object);

  function createGround() {
    const material = createMaterial(textures.grassTop);
    material.baseColor = new Color(0, 0.2, 0);
    material.baseColorTexture!.baseTexture.wrapMode = WRAP_MODES.REPEAT;
    material.baseColorTexture!.transform = new TextureTransform();
    material.baseColorTexture!.transform.scale.set(240);
    const ground = Mesh3D.createPlane(material);
    ground.scale.set(500);
    // The edges of a shadow blend with the depth of what it falls on, so the ground casts too.
    pipeline.enableShadows(ground, shadow);
    return ground;
  }

  return { app, pipeline, sun, shadow, blocks, hand };
}
