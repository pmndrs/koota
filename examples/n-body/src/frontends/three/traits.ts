import { required, trait } from 'koota';
import type * as THREE from 'three';
import type { createScene } from './scene';

export const InstancedMesh = trait(required<THREE.InstancedMesh>());
export const ThreeScene = trait(required<ReturnType<typeof createScene>>());
