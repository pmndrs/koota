import { createActions } from 'koota';
import { repulsorActions } from '../repulsors/actions';

export const pointerActions = createActions((world) => {
  const repulsors = repulsorActions(world);
  let lastSpawnTime = 0;

  return {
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
      repulsors.spawn({ x, y });
    },
  };
});
