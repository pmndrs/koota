import { Circle, Color, Position } from '@examples/wasm-n-body';
import { Index, type World } from 'koota';
import * as THREE from 'three';
import { InstancedMesh } from '../traits/instanced-mesh';

const normalize = (x: number, min: number, max: number) => (x - min) / (max - min);

const dummy = new THREE.Object3D();
const dummyColor = new THREE.Color();

export const syncThreeObjects = ({ world }: { world: World }) => {
  const instanceEnt = world.queryFirst(InstancedMesh);
  if (instanceEnt === undefined) return;

  const instancedMesh = instanceEnt.get(InstancedMesh)!.object;

  const bodies = world.query(Position, Circle, Color, Index);
  instancedMesh.count = bodies.length;
  bodies.each((position, circle, color, index) => {
    dummy.position.set(position.x, position.y, 0);

    const radius = normalize(circle.radius, 0, 60);
    dummy.scale.set(radius, radius, radius);

    dummy.updateMatrix();
    instancedMesh.setMatrixAt(index, dummy.matrix);

    dummyColor.setRGB(
      normalize(color.r, 0, 255),
      normalize(color.g, 0, 255),
      normalize(color.b, 0, 255)
    );
    instancedMesh.setColorAt(index, dummyColor);
  });

  instancedMesh.instanceMatrix.needsUpdate = true;
  instancedMesh.instanceColor!.needsUpdate = true;
};
