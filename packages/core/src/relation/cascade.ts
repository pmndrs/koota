import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { cleanupRelationTarget } from './pairs';
import { ensureRelationSources, getStoredRelationTargets } from './targets';

/**
 * A source dies before its target, so no hook sees a pair that points at a dead entity. Returns
 * true when the entity went back on the stack under the sources that die with it. Otherwise the
 * sources that outlive it let go of it.
 */
export function releaseDependents(
  ctx: WorldContext,
  entity: Entity,
  entityId: number,
  entityQueue: Entity[],
  flags: Uint8Array
): boolean {
  const relations = ctx.relations;
  const offset = entityId & 1023;
  if ((flags[offset] & AWAITING_BIT) === 0) {
    // Awaiting entities are skipped below, which covers a pair to itself and any cycle.
    const base = entityQueue.length;
    flags[offset] |= AWAITING_BIT;
    entityQueue.push(entity);
    // Push relations backwards so the first one defined is popped first.
    for (let r = relations.length - 1; r >= 0; r--) {
      const instance = relations[r];
      if (instance.relationTargets === undefined) continue;
      const sources = ensureRelationSources(ctx, instance)[entityId];
      if (sources === undefined) continue;
      if (instance.trait[$internal].relation![$internal].autoDestroy !== 'source') continue;
      // The queue is a stack, so pushing in bucket order destroys the last source first and each
      // one leaves this bucket from its last slot.
      for (let i = 0; i < sources.length; i++) {
        if (!isAwaitingDestroy(ctx, sources[i])) entityQueue.push(sources[i]);
      }
    }
    if (entityQueue.length !== base + 1) return true;
    entityQueue.pop();
  }
  // Its cascading sources are gone, or it had none.
  flags[offset] &= ~AWAITING_BIT;
  for (let r = 0; r < relations.length; r++) {
    const instance = relations[r];
    if (instance.relationTargets === undefined) continue;
    const sources = ensureRelationSources(ctx, instance)[entityId];
    if (sources === undefined) continue;
    const relation = instance.trait[$internal].relation!;
    // A source that dies with its target cleans the pair up in its own destroy.
    if (relation[$internal].autoDestroy === 'source') continue;
    // Cleanup swap-removes the source from this bucket, so walk it from the end.
    for (let i = sources.length - 1; i >= 0; i--) {
      cleanupRelationTarget(ctx, instance, sources[i], entity);
    }
  }
  return false;
}

/** The entity waits on the destroy stack under the sources that die with it. */
export const AWAITING_BIT = 2;

/**
 * An entity whose cascading sources are being destroyed ahead of it. It is still alive, so its
 * sources can read it from their hooks, and a cycle that reaches it again skips it.
 */
function isAwaitingDestroy(ctx: WorldContext, entity: Entity): boolean {
  const id = getEntityId(entity);
  const flags = ctx.targetFlags[id >>> 10];
  return flags !== undefined && (flags[id & 1023] & AWAITING_BIT) !== 0;
}

/** A pair cannot be added to an entity that is being destroyed or waits to be. */
export function isDyingTarget(ctx: WorldContext, target: Entity): boolean {
  return ctx.destroying === target || isAwaitingDestroy(ctx, target);
}

/** Push owned targets before their pairs are cleared. The stack reverses relation and sibling order. */
export function queueOwnedTargets(
  ctx: WorldContext,
  entity: Entity,
  traits: TraitInstance[],
  count: number
) {
  for (let i = count - 1; i >= 0; i--) {
    const instance = traits[i];
    if (instance.trait[$internal].relation?.[$internal].autoDestroy !== 'target') continue;
    const targets = getStoredRelationTargets(instance, entity);
    if (typeof targets === 'number') {
      if (!isAwaitingDestroy(ctx, targets)) ctx.destroyQueue.push(targets);
    } else {
      for (let j = 0; j < targets.length; j++) {
        if (!isAwaitingDestroy(ctx, targets[j])) ctx.destroyQueue.push(targets[j]);
      }
    }
  }
}
