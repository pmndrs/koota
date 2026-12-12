import { createWorld, trait, type Entity } from 'koota';

/**
 * Spawns and destroys entities of six throwaway archetypes, each a different set of traits, as an
 * app has by the time its frame is hot. A process that has only ever changed entities of one set
 * of traits shows V8 one shape of that work, and V8 then compiles spawn, destroy, add and remove
 * around that shape. No app with a second archetype runs that code. Six is past the four shapes
 * V8 keeps apart at one call. Nothing is added to or removed from a living entity here. Call
 * this first in a bench that measures spawn, destroy, add or remove.
 */
export function warmArchetypes() {
  const traits = Array.from({ length: 6 }, () => trait({ value: 0 }));
  const world = createWorld();
  const entities: Entity[] = [];
  // Sixteen rounds, as in warmWalks, so every call site has recorded what it saw.
  for (let round = 0; round < 16; round++) {
    for (let width = 1; width <= traits.length; width++) {
      for (let i = 0; i < 4; i++) entities.push(world.spawn(...traits.slice(0, width)));
    }
    // The oldest entity of each archetype goes first, as it does when entities die by age.
    for (let i = 0; i < entities.length; i++) entities[i].destroy();
    entities.length = 0;
  }
  world.destroy();
}
