import type { Texture } from 'pixi.js';
import { Container3D, type glTFAsset, Mesh3D } from 'pixi3d/pixi7';
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import type { ItemKind } from '../../../items/hotbar';
import { createModel } from '../assets';
import { createFaces, createMaterial } from '../blocks/meshes';
import { setRotation } from '../rotation';

type Triple = [number, number, number];

/** Wraps an object in a container that moves it, turns it by some degrees and scales it. */
function pose(object: Container3D, position: Triple, degrees: Triple, scale: number) {
  const container = new Container3D();
  container.addChild(object);
  container.position.set(...position);
  container.scale.set(scale);
  const [x, y, z] = degrees.map(MathUtils.degToRad);
  setRotation(container, new Quaternion().setFromEuler(new Euler(x, y, z)));
  return container;
}

// The block that gets placed is dirt, so that is what shows in hand.
function createBlock(dirt: Texture) {
  const normals = [0, 1, 2].flatMap((axis) =>
    [1, -1].map((side) => new Vector3().setComponent(axis, side))
  );
  return new Mesh3D(createFaces(normals), createMaterial(dirt));
}

/** Creates an item as it hangs from the right arm of the player. */
export function createCarriedItem(kind: ItemKind, hammer: glTFAsset, dirt: Texture) {
  switch (kind) {
    case 'hammer':
      return pose(
        pose(createModel(hammer), [0, 0, 0], [0, 100, -17], 0.5),
        [0, -0.66, -0.04],
        [-135, 0, -11],
        1.25
      );
    case 'block':
      return pose(createBlock(dirt), [0, -0.7, -0.1], [75, 45, 0], 0.375);
  }
}

/**
 * Creates an item as the player sees it in first person. The poses are the ones Minecraft uses for
 * its right hand. The hammer first turns to lie along the diagonal of a unit cube, like a sprite.
 */
export function createHandItem(kind: ItemKind, hammer: glTFAsset, dirt: Texture) {
  switch (kind) {
    case 'hammer':
      return pose(
        pose(createModel(hammer), [-0.37, -0.37, 0], [0, 0, -45], 1.3),
        [1.13 / 16, 3.2 / 16, 1.13 / 16],
        [0, -90, 25],
        0.68
      );
    case 'block':
      return pose(createBlock(dirt), [0, 0, 0], [0, 45, 0], 0.4);
  }
}
