import type { Container3D } from 'pixi3d/pixi7';
import type { Quaternion } from 'three';

/** Turns an object by a rotation from the simulation, which does its math with Three. */
export function setRotation(
  object: Pick<Container3D, 'rotationQuaternion'>,
  { x, y, z, w }: Quaternion
) {
  object.rotationQuaternion.set(x, y, z, w);
}
