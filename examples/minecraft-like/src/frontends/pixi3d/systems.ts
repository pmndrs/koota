import { Global, R, system } from 'koota';
import { Camera as PixiCamera } from 'pixi3d/pixi7';
import { Camera } from '../../camera/traits';
import { Player } from '../../player/traits';
import { Position, Rotation } from '../../transform';
import { setRotation } from './rotation';
import { PixiScene, SceneObject } from './traits';

export const syncTransforms = system((world) => {
  world.query(R(Position, Rotation, SceneObject)).each(({ x, y, z }, rotation, object) => {
    object.position.set(x, y, z);
    setRotation(object, rotation);
  });
});

export const syncCamera = system((world) => {
  world.query(Camera, R(Position, Rotation)).each((position, { x, y, z, w }) => {
    PixiCamera.main.position.set(position.x, position.y, position.z);
    // The simulation looks along negative z and Pixi3D along positive z, half a turn around y.
    PixiCamera.main.rotationQuaternion.set(-z, w, x, -y);
  });
});

export const syncSun = system((world) => {
  world.query(Player, R(Position, Global(PixiScene))).each(({ x, y, z }, { sun }) => {
    // Whole steps keep the edges of shadows from shimmering while the player moves.
    sun.position.set(Math.round(x), Math.round(y), Math.round(z));
  });
});
