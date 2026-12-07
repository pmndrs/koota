import type { World } from 'koota';
import { repulsorActions } from '../repulsors/actions';

export function createRepulsorInput(world: World, frustumSize: number) {
  const { spawnRepulsor } = repulsorActions(world);
  let lastSpawnTime = 0;

  return ({ clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>) => {
    const now = performance.now();
    if (now - lastSpawnTime < 100) return;
    lastSpawnTime = now;

    const { innerWidth: width, innerHeight: height } = window;
    const x = (clientX / width - 0.5) * frustumSize * (width / height);
    const y = (0.5 - clientY / height) * frustumSize;
    spawnRepulsor({ x, y });
  };
}
