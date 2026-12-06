import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { refreshTrackingQuery } from '../query/tracking';
import { compileColumnCarry } from '../storage/table';
import type { ColumnCarry } from '../storage/types';
import type { WorldContext } from '../world/types';
import { listeners } from './hooks';
import { dropEntityMembership, holdEntityMembership, setStamp, settleRemoval } from './membership';
import { ensureTraitInstance } from './registry';
import { createTraitDefinition } from './trait';
import type { Trait, TraitInstance } from './types';

/**
 * A remnant is the record of what an entity lost, as stamps are the record of what it changed.
 * While a Removed reader names a plain trait, an entity that loses the trait gains the trait's
 * remnant: a plain trait with the same fields, which holds the value that was lost. The remnant's
 * log lists the entities that hold it, in the order they gained it, for its readers to release
 * once they have read them. A remnant nobody reads is stopped.
 */

/** Whether a Removed term on the trait reads it through a remnant. */
export function leavesRemnant(trait: Trait): boolean {
  const context = trait[$internal];
  return context.kind === 'trait' && context.machine === undefined && context.remnantOf === undefined;
}

/** Whether a trait instance is a remnant. */
export /* @inline @pure */ function isRemnant(instance: TraitInstance): boolean {
  return instance.remnantLog !== null;
}

/**
 * The remnant of a trait, made once and shared by every world. It is a plain trait that starts in
 * the tables, so a world whose entities gain and lose it often moves it to storage by entity id,
 * as it would any trait, and then gaining and losing it moves no row.
 */
export function getRemnantTrait(trait: Trait): Trait {
  const context = trait[$internal];
  if (context.remnant === undefined) {
    const remnant = createTraitDefinition(trait.schema, 'trait', undefined, 'table', false);
    remnant[$internal].remnantOf = trait;
    context.remnant = remnant;
  }
  return context.remnant;
}

/** Starts the remnant of a trait in a world, for its first Removed reader. */
export function ensureRemnant(ctx: WorldContext, instance: TraitInstance): TraitInstance {
  if (instance.remnant !== null) return instance.remnant;
  const remnant = ensureTraitInstance(ctx, getRemnantTrait(instance.trait));
  const context = instance.trait[$internal];
  remnant.remnantLog = {
    source: instance,
    entities: [],
    stamps: [],
    scratch:
      context.type === 'soa' && !context.required
        ? (instance.trait.record() as Record<string, unknown>)
        : undefined,
    carries: [],
    carried: undefined,
    carriedTo: undefined,
    pinned: 0,
    pinner: null,
    pinnedAt: 0,
  };
  instance.remnant = remnant;
  ctx.remnantTraits.push(instance);
  listeners.revision++;
  return remnant;
}

/**
 * Stops a remnant nobody reads any more. Every entity has let go of it by now. Its trait stops
 * leaving it, and a reader made later starts it again.
 */
export function stopRemnant(ctx: WorldContext, remnant: TraitInstance) {
  const source = remnant.remnantLog!.source;
  source.remnant = null;
  ctx.remnantTraits.splice(ctx.remnantTraits.indexOf(source), 1);
  remnant.remnantLog = null;
  remnant.stamps = null;
  ctx.stamped.splice(ctx.stamped.indexOf(remnant), 1);
  listeners.revision++;
}

/** The value an entity holds of a trait, read before the trait goes. A tag has none. */
export function readLostValue(ctx: WorldContext, eid: number, instance: TraitInstance): unknown {
  const context = instance.trait[$internal];
  if (context.type === 'tag') return undefined;
  const scratch = instance.remnant!.remnantLog!.scratch;
  return scratch !== undefined
    ? context.getInto(ctx, eid, instance.store, scratch)
    : context.get(ctx, eid, instance.store);
}

/**
 * The copy of a table trait's value into its remnant's column, for the stores both have now. Each
 * may move out of the tables, which gives it a new store.
 */
export function ensureRemnantCarry(instance: TraitInstance, remnant: TraitInstance) {
  const log = remnant.remnantLog!;
  if (log.carried !== instance.store || log.carriedTo !== remnant.store) {
    log.carried = instance.store;
    log.carriedTo = remnant.store;
    log.carries = [
      compileColumnCarry(
        instance.trait.schema,
        instance.trait[$internal].type,
        instance.store,
        remnant.store
      ),
    ];
  }
  return log.carries as readonly ColumnCarry[];
}

/**
 * The entity gained the remnant. Its readers only ask when a remnant was gained, so that is the one
 * stamp it takes, and a reader with listeners hears of it at once. The log keeps the order.
 */
export function recordRemnant(ctx: WorldContext, entity: Entity, remnant: TraitInstance) {
  const log = remnant.remnantLog!;
  const now = ctx.reads;
  log.entities.push(entity);
  log.stamps.push(now);
  // Its readers find entities through the log, so the stamp needs no block summary.
  setStamp(remnant.stamps!.added, getEntityId(entity), now);
  refreshRemnantReaders(ctx, entity, remnant);
}

/**
 * The Removed readers of a remnant with listeners hear of an entity gaining or losing it at once.
 * The others keep no set and read the log.
 */
export function refreshRemnantReaders(ctx: WorldContext, entity: Entity, remnant: TraitInstance) {
  const readers = remnant.trackingQueries;
  for (let i = 0; i < readers.length; i++) {
    if (readers[i].watched) refreshTrackingQuery(ctx, readers[i], entity, true);
  }
}

/** Gives an entity a remnant kept by entity id, holding the value it lost. No row moves. */
export function gainRemnantById(
  ctx: WorldContext,
  eid: number,
  remnant: TraitInstance,
  value: unknown
) {
  remnant.trait[$internal].add(ctx, eid, remnant.store, value as never);
  holdEntityMembership(eid, remnant);
}

/** Takes a remnant kept by entity id off an entity, letting go of its value where it stands. */
export function dropRemnantById(ctx: WorldContext, eid: number, remnant: TraitInstance) {
  remnant.trait[$internal].remove(ctx, eid, remnant.store);
  dropEntityMembership(eid, remnant);
  settleRemoval(eid, remnant);
}
