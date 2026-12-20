import { required, trait } from 'koota';
import type { Object3D } from 'three';

export const SceneObject = trait(required<Object3D>());
