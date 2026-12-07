import { createActions } from 'koota';
import { Color, type InstancedMesh as ThreeInstancedMesh } from 'three';
import { repulsorActions } from '../repulsors/actions';
import { InstancedMesh } from './traits';

export const frontendActions = createActions((world) => {
  const { spawnRepulsor } = repulsorActions(world);
  let lastSpawnTime = 0;

  return {
    setInstanceMesh: (mesh: ThreeInstancedMesh | null) => {
      if (!mesh) {
        world.remove(InstancedMesh);
        return;
      }
      mesh.count = 0;
      mesh.setColorAt(0, new Color(1, 1, 1));
      world.upsert(InstancedMesh, { object: mesh });
    },

    spawnAtPointer: (
      { clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>,
      frustumSize: number
    ) => {
      const now = performance.now();
      if (now - lastSpawnTime < 100) return;
      lastSpawnTime = now;

      const { innerWidth: width, innerHeight: height } = window;
      const x = (clientX / width - 0.5) * frustumSize * (width / height);
      const y = (0.5 - clientY / height) * frustumSize;
      spawnRepulsor({ x, y });
    },
  };
});
