import type { BlockBatch } from './blocks/batch';
import { required, trait } from 'koota';
import type { Object3D } from 'three';

// Mounted objects belong to the view, separate from simulation data.
export const Ref = trait(required<Object3D>());
export const ColliderDebugRef = trait(required<Object3D>());
export const BlockInstances = trait(required<BlockBatch>());
