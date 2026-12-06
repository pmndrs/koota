import type { World } from 'koota';
import { spawnRepulsor } from '../repulsors/actions';

export function createRepulsorInput(world: World, frustumSize: number) {
  let lastSpawnTime = 0;

  return ({ clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>) => {
    const now = performance.now();
    if (now - lastSpawnTime < 100) return;
    lastSpawnTime = now;

    const { innerWidth: width, innerHeight: height } = window;
    const x = (clientX / width - 0.5) * frustumSize * (width / height);
    const y = (0.5 - clientY / height) * frustumSize;
    spawnRepulsor(world, { x, y });
  };
}
