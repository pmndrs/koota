import { required, trait } from 'koota';
import type { Container3D } from 'pixi3d/pixi7';
import type { createExplosion, createShip } from './models';

// The object on the stage that follows the transform of an entity.
export const SceneObject = trait(required<Container3D>());
export const Ship = trait(required<ReturnType<typeof createShip>>());
export const Sparks = trait(required<ReturnType<typeof createExplosion>>());
// Rises to one while an object grows to its full size.
export const Growth = trait({ progress: 0 });
