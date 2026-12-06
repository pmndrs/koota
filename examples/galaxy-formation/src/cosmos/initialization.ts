import type { World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { DarkMatter } from '../dark-matter/traits';
import { Gas } from '../gas/traits';
import {
  CLOUD_MASS,
  CLOUD_RADIUS,
  DARK_MATTER_COUNT,
  DARK_MATTER_SHARE,
  EXPANSION,
  GAS_COUNT,
  SPIN,
} from './config';

const point = { x: 0, y: 0, z: 0 };

function randomInSphere(radius: number) {
  do {
    point.x = Math.random() * 2 - 1;
    point.y = Math.random() * 2 - 1;
    point.z = Math.random() * 2 - 1;
  } while (point.x * point.x + point.y * point.y + point.z * point.z > 1);
  point.x *= radius;
  point.y *= radius;
  point.z *= radius;
  return point;
}

/**
 * Seeds an even cloud of dark matter and gas, still expanding with the universe and turning
 * slowly about the y axis. Random placement leaves small lumps, which gravity grows into clumps.
 * The cloud slows, turns around and falls in on itself.
 */
export function initializeCosmos(world: World) {
  const escapeSpeed = Math.sqrt((2 * CLOUD_MASS) / CLOUD_RADIUS);
  const orbitSpeed = Math.sqrt(CLOUD_MASS / CLOUD_RADIUS);
  const expansion = (EXPANSION * escapeSpeed) / CLOUD_RADIUS;
  const spin = (SPIN * orbitSpeed) / CLOUD_RADIUS;

  const seed = (count: number, mass: number, kind: typeof DarkMatter | typeof Gas) => {
    for (let i = 0; i < count; i++) {
      const { x, y, z } = randomInSphere(CLOUD_RADIUS);
      world.spawn(
        kind,
        Position({ x, y, z }),
        Velocity({ x: expansion * x + spin * z, y: expansion * y, z: expansion * z - spin * x }),
        Mass({ value: mass })
      );
    }
  };

  seed(DARK_MATTER_COUNT, (CLOUD_MASS * DARK_MATTER_SHARE) / DARK_MATTER_COUNT, DarkMatter);
  seed(GAS_COUNT, (CLOUD_MASS * (1 - DARK_MATTER_SHARE)) / GAS_COUNT, Gas);
}
