import { required, trait } from 'koota';
import type { InstancedMesh3D } from 'pixi3d/pixi7';

// The instance of the circle that draws a body.
export const CircleInstance = trait(required<InstancedMesh3D>());
