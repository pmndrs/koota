import { createWorld, trait, type Entity } from 'koota';

/**
 * Spawns and destroys entities that hold one to six throwaway traits, as an app has by the time
 * its frame is hot. Spawn and destroy add and remove trait by trait, so this runs six traits
 * through that code. A process that has only ever added and removed one trait lets V8 compile the
 * code around that trait, which no app with several traits runs. Six is past the four shapes V8
 * keeps apart at one call. Call this first in a bench that measures spawn, destroy, add or
 * remove.
 */
export function warmTraits() {
  const traits = Array.from({ length: 6 }, () => trait({ value: 0 }));
  const world = createWorld();
  const entities: Entity[] = [];
  // Sixteen rounds, as in warmWalks, so every call site has recorded what it saw.
  for (let round = 0; round < 16; round++) {
    for (let count = 1; count <= traits.length; count++) {
      for (let i = 0; i < 4; i++) entities.push(world.spawn(...traits.slice(0, count)));
    }
    for (let i = 0; i < entities.length; i++) entities[i].destroy();
    entities.length = 0;
  }
  world.destroy();
}
