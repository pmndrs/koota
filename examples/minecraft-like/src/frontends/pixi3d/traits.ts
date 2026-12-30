import { required, trait } from 'koota';
import type { Container3D } from 'pixi3d/pixi7';
import type { createScene } from './scene';

export const PixiScene = trait(required<ReturnType<typeof createScene>>());
// The object on the stage that follows the position and rotation of an entity.
export const SceneObject = trait(required<Container3D>());
