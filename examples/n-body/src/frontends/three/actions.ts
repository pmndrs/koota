import { createActions } from 'koota';
import { Color, type InstancedMesh as ThreeInstancedMesh } from 'three';
import { BodyBuffer } from '../../graphics/traits';
import { InstancedMesh } from './traits';

export const meshActions = createActions((world) => ({
  setMesh: (mesh: ThreeInstancedMesh | null) => {
    if (!mesh) {
      world.remove(InstancedMesh, BodyBuffer);
      return;
    }
    mesh.count = 0;
    mesh.setColorAt(0, new Color(1, 1, 1));
    world.upsert(InstancedMesh, mesh);
    // Three creates both instance attributes as float32 arrays. Pack directly into them.
    world.upsert(BodyBuffer, {
      matrices: mesh.instanceMatrix.array as Float32Array<ArrayBuffer>,
      colors: mesh.instanceColor!.array as Float32Array<ArrayBuffer>,
      count: 0,
    });
  },
}));
