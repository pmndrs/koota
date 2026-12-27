import { makeRoom, placeRows } from '../archetype/rows';
import { settleWorld } from '../command/buffer';
import { $internal } from '../internal';
import { fillDefaultRows } from '../storage/table';
import type { ConfigurableTrait } from '../trait/types';
import type { World, WorldContext } from '../world/types';
import { activateEntity, reserveEntity } from './entity-index';
import { isSpawnQuiet } from './spawn';
import { getSpawnPlan } from './spawn-plan';

/**
 * Adds the rows of a loop that only counts and spawns the same traits each time, and returns where
 * the loop goes on, which is behind all of them or where it was. The Vite plugin starts the loop
 * there, so the loop still makes every spawn that has to be made on its own. That is one somebody
 * is told of or one with a value that is no constant default. It is no public API.
 */
export function spawnRows(
  world: World,
  from: number,
  to: number,
  traits: ConfigurableTrait[]
): number {
  if (typeof from !== 'number' || typeof to !== 'number') return from;
  const count = Math.ceil(to - from);
  // Finding out takes as long as a few spawns.
  if (!(count > 16)) return from;
  const ctx: WorldContext | undefined = world[$internal];
  if (ctx === undefined || ctx.deferDepth !== 0 || ctx.destroying !== undefined || ctx.destroyed)
    return from;
  for (const trait of traits) {
    if (typeof trait !== 'function' || trait[$internal]?.kind !== 'trait') return from;
  }
  const { archetype, instances } = getSpawnPlan(ctx, traits.slice());
  if (
    archetype.instances.length !== instances.length ||
    !instances.every(({ context }) => context.direct) ||
    !isSpawnQuiet(ctx, archetype)
  )
    return from;

  makeRoom(archetype, count);
  const { entityIndex: index, archetypes: graph } = ctx;
  const alive = index.aliveCount;
  const first = archetype.entities.length;
  for (let i = 0; i < count; i++) activateEntity(index, reserveEntity(index));
  placeRows(graph, archetype, index.dense, alive, count);
  fillDefaultRows(instances, archetype.id, first, first + count);
  for (const instance of instances) instance.version++;
  if (ctx.unsettled) settleWorld(ctx);
  return from + count;
}
