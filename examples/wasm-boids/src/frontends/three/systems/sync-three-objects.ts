import { Position } from '../../../flock';
import { Index, type World } from 'koota';
import * as THREE from 'three';
import { InstancedMesh } from '../traits/instanced-mesh';

const dummy = new THREE.Object3D();
const dummyColor = new THREE.Color();

export const syncThreeObjects = ({ world }: { world: World }) => {
  const instanceEnt = world.queryFirst(InstancedMesh);
  if (instanceEnt === undefined) return;

  const instancedMesh = instanceEnt.get(InstancedMesh)!.object;

  const bodies = world.query(Position, Index);
  instancedMesh.count = bodies.length;
  bodies.each((position, index) => {
    dummy.position.set(position.x, position.y, position.z);
    dummy.scale.set(1, 1, 1);

    dummy.updateMatrix();
    instancedMesh.setMatrixAt(index, dummy.matrix);

    dummyColor.setRGB(0.5, 0.5, 0.5);
    instancedMesh.setColorAt(index, dummyColor);
  });

  instancedMesh.instanceMatrix.needsUpdate = true;
  instancedMesh.instanceColor!.needsUpdate = true;
};
