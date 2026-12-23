import { trait } from 'koota';

const shapes = [trait({ size: 1 }), trait({ size: 2 }), trait({ size: 3 }), trait({ size: 4 })];
const materials = [trait({ density: 1 }), trait({ density: 2 }), trait({ density: 3 })];

/**
 * Two traits an entity holds for life and no walk asks about. With one kind every entity holds the
 * same two. With 12 they spread the entities over 12 times the archetypes. An entity holds as much
 * data either way, so a bench that runs both measures fragmentation alone.
 */
export function kindTraits(index: number, kinds: 1 | 12) {
  const kind = (Math.imul(index + 1, 0x85ebca6b) >>> 8) % kinds;
  return [shapes[kind % 4], materials[Math.floor(kind / 4)]] as const;
}
