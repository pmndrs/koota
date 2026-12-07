import type { Entity, World } from 'koota';
import { mulberry32 } from 'math/random';

/**
 * Gives the world a past before a bench spawns its entities. It spawns three entities for every
 * one to come and destroys two of them in no order, so the entities that follow are given ids
 * from all over the id space, as they would be after a few seconds of play. The others that
 * survive stay among them.
 */
export function churn(world: World, count: number, random: ReturnType<typeof mulberry32.create>) {
  const others: Entity[] = [];
  for (let i = 0; i < count * 3; i++) others.push(world.spawn());
  for (let i = others.length - 1; i > 0; i--) {
    const j = Math.floor(mulberry32.sample(random) * (i + 1));
    const swap = others[i];
    others[i] = others[j];
    others[j] = swap;
  }
  for (let i = 0; i < count * 2; i++) others[i].destroy();
}
