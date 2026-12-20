import { createActions } from 'koota';
import { Color, type InstancedMesh as ThreeInstancedMesh } from 'three';
import { InstancedMesh } from './traits';

export const meshActions = createActions((world) => ({
  setMesh: (mesh: ThreeInstancedMesh | null) => {
    if (!mesh) {
      world.remove(InstancedMesh);
      return;
    }
    mesh.count = 0;
    // Setting a color creates the mesh's color attribute.
    mesh.setColorAt(0, new Color(1, 1, 1));
    world.upsert(InstancedMesh, mesh);
  },
}));
