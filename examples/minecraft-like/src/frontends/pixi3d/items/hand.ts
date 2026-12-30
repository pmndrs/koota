import { BUFFER_BITS, State, type Renderer } from 'pixi.js';
import {
  Camera,
  Container3D,
  LightingEnvironment,
  MaterialRenderPass,
  Mesh3D,
  type StandardMaterial,
} from 'pixi3d/pixi7';
import { Vector3 } from 'three';
import { createAmbientLight, createDirectionalLight } from '../lighting';

/** Draws over the finished world, so what the player holds never sinks into a block. */
export class HandRenderPass extends MaterialRenderPass {
  constructor(renderer: Renderer) {
    super(renderer, 'hand');
  }

  render(meshes: Mesh3D[]) {
    if (meshes.length === 0) return;
    // Clearing depth needs depth writes, which water turns off.
    this.renderer.state.set(new State());
    this.renderer.framebuffer.clear(0, 0, 0, 0, BUFFER_BITS.DEPTH);
    super.render(meshes);
  }
}

/** Creates the first-person hand. It has its own camera and lights, which stay fixed to the view. */
export function createHand(renderer: Renderer) {
  const camera = new Camera(renderer);
  camera.position.set(0, 0, 0);
  camera.fieldOfView = 70;
  camera.near = 0.05;
  camera.far = 10;

  const lighting = new LightingEnvironment(renderer, createAmbientLight(0.4));
  lighting.lights.push(
    createDirectionalLight(new Vector3(0.2, 1, -0.7), 0.45),
    createDirectionalLight(new Vector3(-0.2, 1, 0.7), 0.45)
  );

  // The view bobs with each step, and the arm swings within it.
  const object = new Container3D();
  const arm = object.addChild(new Container3D());

  /** Puts an item in the hand and draws it in the pass of the hand. */
  function hold(item: Container3D) {
    const visit = (node: Container3D) => {
      if (node instanceof Mesh3D) {
        const material = node.material as StandardMaterial;
        material.camera = camera;
        material.lightingEnvironment = lighting;
        node.disableRenderPass('material');
        node.enableRenderPass('hand');
      }
      for (const child of node.children) visit(child as Container3D);
    };
    visit(item);
    arm.addChild(item);
  }

  return { object, arm, hold };
}
