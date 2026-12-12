import { isTraitQuiet } from '../archetype/graph';
import { markRow } from '../archetype/marks';
import {
  addEntityTrait,
  addSparseTraits,
  addTableTrait,
  addTraitToEntity,
  moveEntity,
  NONE,
  placeTraits,
} from '../archetype/move';
import { readArchetypeId } from '../archetype/row-pages';
import { assertsEnabled } from '../build-flags';
import { publishBatch } from '../command/batch';
import { beginRootDefer, deferCommand, endRootDefer, runCommand } from '../command/buffer';
import type { WriteBatch } from '../command/types';
import { assertEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { addIdentifierPair } from '../identifier/ownership';
import type { IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { addMachineTrait } from '../machine/transitions';
import { reconcileBatch } from '../query/reconciliation';
import { addRelationPair, setRelationPairRecord } from '../relation/pairs';
import { isRelationPair } from '../relation/relation';
import { hasRelationToTarget } from '../relation/targets';
import type { RelationPair } from '../relation/types';
import { noop } from '../storage/accessors';
import type { WorldContext } from '../world/types';
import { holdTraitAdded, returnLists, startList } from './add-batch';
import { emitTraitAdded, notifyTraitChanged } from './hooks';
import { EMPTY_MASK_PAGE } from './mask-table';
import { hasTraitMembership, holdEntityMembership, holdsTrait } from './membership';
import { getTraitInstance, registerTrait } from './registry';
import type { AddBatch, ConfigurableTrait, Trait, TraitInstance } from './types';

export function addOneTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  if (assertsEnabled) assertEntityAlive(ctx, entity);
  if (ctx.deferDepth !== 0) {
    const bare = typeof config === 'function';
    const trait = bare ? (config as Trait) : Array.isArray(config) ? (config[0] as Trait) : undefined;
    if (trait !== undefined && trait[$internal].kind === 'trait') {
      deferCommand(ctx, applyAttachTrait, entity, config, undefined);
    } else {
      deferAddOneTrait(ctx, entity, config);
    }
    return;
  }
  if (!ctx.unsettled) {
    const bare = typeof config === 'function';
    if (bare || Array.isArray(config)) {
      const trait = (bare ? config : (config as [Trait, unknown])[0]) as Trait;
      const value = bare ? undefined : (config as [Trait, unknown])[1];
      const traitCtx = trait[$internal];
      if (
        traitCtx.kind === 'trait' &&
        traitCtx.direct &&
        (value === undefined || typeof value === 'object')
      ) {
        const instance = getTraitInstance(ctx.traitInstances, trait);
        if (instance !== undefined && isTraitQuiet(instance)) {
          const eid = getEntityId(entity);
          if (instance.splits) {
            if (instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] !== true) {
              addTableTrait(ctx, entity, instance, value);
            }
          } else if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) === 0) {
            if (traitCtx.add !== noop) traitCtx.add(ctx, eid, instance.store, value);
            holdEntityMembership(eid, instance);
          }
          return;
        }
      }
    }
  }
  beginRootDefer(ctx);
  try {
    applyAddOne(ctx, entity, config);
  } finally {
    endRootDefer(ctx);
  }
}

/** Adds several traits from an array already owned by the entry point. */
export function addManyTraits(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  if (assertsEnabled) assertEntityAlive(ctx, entity);
  if (ctx.deferDepth !== 0) {
    if (traits.length !== 0) deferCommand(ctx, applyAddTrait, entity, traits, undefined);
    return;
  }
  beginRootDefer(ctx);
  try {
    applyAddSeveral(ctx, entity, traits);
  } finally {
    endRootDefer(ctx);
  }
}

export /* @inline */ function addTrait(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[]
) {
  if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
  }
  if (ctx.deferDepth !== 0) {
    // One trait is logged as it is. More are spread again instead of handing over the rest array,
    // which would make every immediate add allocate it once this branch has run.
    if (traits.length === 1) deferAddOneTrait(ctx, entity, traits[0]);
    else deferAddTrait(ctx, entity, ...traits);
  } else {
    beginRootDefer(ctx);
    try {
      // The rest array is handed to no call, so an add of one trait never allocates it.
      if (traits.length === 1) applyAddOne(ctx, entity, traits[0]);
      else applyAddRest(ctx, entity, ...traits);
    } finally {
      endRootDefer(ctx);
    }
  }
}

/** Logs the add of one trait, the common case, with no argument array. */
export function deferAddOneTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  deferCommand(ctx, applyAddOne, entity, config, undefined);
}

/** Logs the add of several traits. The rest parameter is the array the command keeps. */
export function deferAddTrait(ctx: WorldContext, entity: Entity, ...traits: ConfigurableTrait[]) {
  deferCommand(ctx, applyAddTrait, entity, traits, undefined);
}

/**
 * Adds several traits. The rest parameter is an array of its own, so the caller's rest array is
 * never handed over.
 */
export function applyAddRest(ctx: WorldContext, entity: Entity, ...traits: ConfigurableTrait[]) {
  applyAddSeveral(ctx, entity, traits);
}

/** Adds traits to a live entity inside the caller's defer scope. */
export function applyAddTrait(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  if (traits.length === 1) applyAddOne(ctx, entity, traits[0]);
  else applyAddSeveral(ctx, entity, traits);
}

/**
 * One trait is one edge of the entity's archetype. It takes the trait itself, so the common add
 * needs no argument array, and it is the command a deferred add of one trait logs.
 */
export function applyAddOne(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  let trait: Trait;
  let params: Record<string, any> | undefined;
  if (typeof config === 'function') {
    trait = config as Trait;
  } else if (Array.isArray(config)) {
    trait = config[0];
    params = config[1];
  } else {
    addPair(ctx, entity, config, [config], 0, undefined);
    return;
  }
  // One instance load serves the membership check, registration and the add.
  const eid = getEntityId(entity);
  let instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance !== undefined && holdsTrait(ctx, eid, instance)) return;
  if (trait[$internal].kind === 'machine') {
    addMachineTrait(ctx, entity, trait, params, [config], undefined);
    return;
  }
  if (instance === undefined) instance = registerTrait(ctx, trait);
  addTraitToEntity(ctx, entity, instance, params);
}

/**
 * Adds several traits as one change. Plain traits alone are one move, which places them, tells
 * the queries once and then runs the hooks. A pair, an identifier or a machine state is written
 * by its own domain, so the first of them makes the rest of the add a batch.
 */
function applyAddSeveral(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  const batch = ctx.addBatch;
  // A row moves once, so every value is gathered before anything is stored.
  let added: TraitInstance[] | undefined;
  let values: unknown[] | undefined;
  let hasTable = false;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    let trait: Trait | undefined;
    let params: Record<string, any> | undefined;
    if (typeof config === 'function') trait = config as Trait;
    else if (Array.isArray(config)) {
      trait = config[0];
      params = config[1];
    }
    if (trait === undefined || trait[$internal].kind === 'machine') {
      applyAddBatch(ctx, entity, traits, i, added, values);
      return;
    }
    const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
    // A trait the entity holds or an earlier config adds is skipped.
    const held = instance.splits
      ? instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] === true
      : (instance.masks[pageId][slot] & instance.bitflag) !== 0;
    if (held || (added !== undefined && added.includes(instance))) {
      continue;
    }
    if (instance.splits) hasTable = true;
    if (added === undefined) {
      added = startList(batch.traits, instance);
      values = startList(batch.values, params);
      batch.traits = batch.values = undefined;
    } else {
      added.push(instance);
      values!.push(params);
    }
  }
  if (added !== undefined) {
    if (hasTable) moveEntity(ctx, entity, added, values!, NONE);
    else addSparseTraits(ctx, entity, eid, added, values!);
    returnLists(batch, added, values!);
  }
}

/**
 * The rest of an add from its first pair, identifier or machine state on, in three phases. Write
 * puts every argument in place. Plain traits that follow one another are placed in one move, and
 * the others are written by their own domains, which take the batch and leave their later phases
 * to it. Reconcile then matches queries against the final state, and notify runs hooks in argument
 * order. The plain traits gathered before the first of the others come along.
 */
function applyAddBatch(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[],
  from: number,
  added: TraitInstance[] | undefined,
  values: unknown[] | undefined
) {
  const batch = ctx.addBatch;
  // A spawn inside a hook adds while another add is still publishing. Each add works above the
  // marks it found and returns to them.
  const gainedStart = batch.gainedCount;
  const flippedStart = batch.flippedCount;
  const updateStart = batch.updateCount;
  const hookStart = batch.hookCount;
  const eid = getEntityId(entity);
  try {
    for (let i = from; i < traits.length; i++) {
      const config = traits[i];
      let trait: Trait | undefined;
      let params: Record<string, any> | undefined;
      if (typeof config === 'function') trait = config as Trait;
      else if (Array.isArray(config)) {
        trait = config[0];
        params = config[1];
      }
      if (trait === undefined || trait[$internal].kind === 'machine') {
        if (added !== undefined) {
          placeGained(ctx, entity, batch, added, values!);
          added = values = undefined;
        }
        if (trait === undefined) {
          addPair(ctx, entity, config as RelationPair | IdentifierPair, traits, i, batch);
        } else if (!hasTraitMembership(ctx, entity, trait)) {
          addMachineTrait(ctx, entity, trait, params, traits, batch);
        }
        continue;
      }
      const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
      if (holdsTrait(ctx, eid, instance) || (added !== undefined && added.includes(instance))) {
        continue;
      }
      if (added === undefined) {
        added = startList(batch.traits, instance);
        values = startList(batch.values, params);
        batch.traits = batch.values = undefined;
      } else {
        added.push(instance);
        values!.push(params);
      }
    }
    if (added !== undefined) placeGained(ctx, entity, batch, added, values!);
  } finally {
    // An argument that fails leaves the ones before it added, so they still publish.
    publishAddBatch(ctx, entity, batch, gainedStart, flippedStart, updateStart, hookStart);
  }
}

/** The write phase of plain traits in a batch. They reconcile and notify with the rest of it. */
function placeGained(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  added: TraitInstance[],
  values: unknown[]
) {
  placeTraits(ctx, entity, added, values);
  for (let i = 0; i < added.length; i++) {
    batch.gained[batch.gainedCount++] = added[i];
    holdTraitAdded(batch, added[i], undefined);
  }
  returnLists(batch, added, values);
}

/** Reconcile queries, then deliver hooks in argument order. A hook that throws ends the delivery. */
function publishAddBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  gainedStart: number,
  flippedStart: number,
  updateStart: number,
  hookStart: number
) {
  try {
    if (batch.gainedCount !== gainedStart || batch.updateCount !== updateStart) {
      if (ctx.subscribedQueryCount) {
        batchQueryUpdates(ctx, entity, reconcileBatch, batch, gainedStart, flippedStart, updateStart);
      } else reconcileBatch(ctx, entity, batch, gainedStart, flippedStart, updateStart);
    }
    if (batch.hookCount !== hookStart) {
      runHeldCalls(ctx, entity, batch.hooks, hookStart, batch.hookCount);
    }
  } finally {
    batch.gainedCount = gainedStart;
    batch.flippedCount = flippedStart;
    batch.updateCount = updateStart;
    batch.hookCount = hookStart;
  }
}

/** Membership is final here, so nothing can match a query that the whole add does not. */
function reconcileBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  gainedStart: number,
  flippedStart: number,
  updateStart: number
) {
  runHeldCalls(ctx, entity, batch.updates, updateStart, batch.updateCount);
  reconcileGainedTraits(ctx, entity, batch, gainedStart, flippedStart);
}

function runHeldCalls(
  ctx: WorldContext,
  entity: Entity,
  calls: unknown[],
  start: number,
  end: number
) {
  for (let i = start; i < end; i += 6) {
    const call = calls[i];
    if (typeof call !== 'function') {
      emitTraitAdded(entity, call as TraitInstance, calls[i + 1] as string | number);
    } else {
      call(ctx, entity, calls[i + 1], calls[i + 2], calls[i + 3], calls[i + 4], calls[i + 5]);
    }
  }
}

/**
 * The whole add of one plain trait to an entity, written once for each storage. An entity method
 * calls the one its trait carries with nothing decided before. The steps a trait stored by
 * entity id takes are then compiled from what such traits have done and never from what table
 * traits did, whatever else the program has run and whichever storage the trait was in before.
 */
export function attachEntityTrait(
  entity: Entity,
  trait: Trait,
  value: unknown,
  config: ConfigurableTrait
) {
  const eid = getEntityId(entity);
  const pageIndex = eid >>> 10;
  const ctx = sharedPageOwners[pageIndex];
  if (ctx === null) return;
  if (ctx.deferDepth !== 0) {
    deferCommand(ctx, applyAttachTrait, entity, config, undefined);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance !== undefined && !ctx.unsettled && instance.quiet) {
    const page = instance.masks[pageIndex];
    if (page !== EMPTY_MASK_PAGE) {
      const slot = (eid << 22) >>> 20;
      const mask = page[slot];
      const bit = instance.bitflag;
      if ((mask & bit) !== 0) return;
      const traitCtx = trait[$internal];
      if (traitCtx.direct && (value === undefined || typeof value === 'object')) {
        const add = traitCtx.add;
        if (add !== noop) add(ctx, eid, instance.store, value);
        page[slot] = mask | bit;
        instance.membership++;
        const marks = instance.marks;
        if (marks !== null) markRow(marks, eid);
        instance.version++;
        return;
      }
    }
  }
  attachEntityTraitSlow(ctx, entity, trait, value);
}

function attachEntityTraitSlow(ctx: WorldContext, entity: Entity, trait: Trait, value: unknown) {
  const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
  const eid = getEntityId(entity);
  if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) !== 0) return;
  beginRootDefer(ctx);
  try {
    addEntityTrait(ctx, entity, instance, value);
  } finally {
    endRootDefer(ctx);
  }
}

/**
 * Deferred single-trait add shared by both storages so settleWorld sees one call target before
 * and after promotion. Table work stays out of line so it does not consume settleWorld's inlining
 * budget ahead of sparse adds.
 */
function applyAttachTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  const bare = typeof config === 'function';
  const trait = (bare ? config : (config as [Trait, unknown])[0]) as Trait;
  const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
  const eid = getEntityId(entity);
  const value = bare ? undefined : (config as [Trait, unknown])[1];
  if (instance.splits) {
    applyAttachTableSlow(ctx, entity, eid, instance, value);
    return;
  }
  if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) !== 0) return;
  const traitCtx = trait[$internal];
  if (
    isTraitQuiet(instance) &&
    traitCtx.direct &&
    (value === undefined || typeof value === 'object')
  ) {
    if (traitCtx.add !== noop) traitCtx.add(ctx, eid, instance.store, value);
    holdEntityMembership(eid, instance);
    return;
  }
  addEntityTrait(ctx, entity, instance, value);
}

function applyAttachTableSlow(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  instance: TraitInstance,
  value: unknown
) {
  if (instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] === true) return;
  addTableTrait(ctx, entity, instance, value);
}

/** Pairs are the only configs that are neither a trait nor a tuple. Kept out of line as the rare case. */
export function addPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair | IdentifierPair,
  traits: ConfigurableTrait[],
  offset: number,
  batch: WriteBatch | undefined
) {
  if (isRelationPair(pair)) addRelationPair(ctx, entity, pair, batch);
  else if (pair.identifier[$internal].scope !== undefined) {
    addScopedIdentifierPair(ctx, entity, pair, traits, offset, batch);
  } else addIdentifierPair(ctx, entity, pair, batch);
}

/**
 * Apply a following parent pair before a name can claim a temporary root key. The name then
 * resolves in whatever scope the entity holds, even when the parent pair was skipped.
 */
function addScopedIdentifierPair(
  ctx: WorldContext,
  entity: Entity,
  pair: IdentifierPair,
  traits: ConfigurableTrait[],
  offset: number,
  batch: WriteBatch | undefined
) {
  const scope = pair.identifier[$internal].scope!;
  for (let i = offset + 1; i < traits.length; i++) {
    const next = traits[i];
    if (isRelationPair(next) && next.relation === scope) {
      addRelationPair(ctx, entity, next, batch);
      break;
    }
  }
  addIdentifierPair(ctx, entity, pair, batch);
}

/** Set the value where the trait or pair is present and add it with the value where it is absent. */
export /* @inline */ function upsertTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  value: any
) {
  if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
  }

  if (ctx.deferDepth === 0 && typeof trait === 'function' && hasTraitMembership(ctx, entity, trait)) {
    // Upsert takes no callback, so the value is written as given.
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
    trait[$internal].set(ctx, getEntityId(entity), instance.store, value);
    notifyTraitChanged(ctx, entity, instance);
  } else /* @cold */ {
    // Pairs and additions run out of line so the present trait write stays small enough to inline.
    // Inside a scope the whole upsert waits, since whether the trait is present is decided then.
    runCommand(ctx, applyUpsertTrait, entity, trait, value);
  }
}

/** The upsert as a command. Presence is checked when it applies, so the last upsert wins. */
export function applyUpsertTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  value: any
) {
  if (typeof trait === 'function') {
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance !== undefined && hasTraitMembership(ctx, entity, trait)) {
      trait[$internal].set(ctx, getEntityId(entity), instance.store, value);
      notifyTraitChanged(ctx, entity, instance);
    } else {
      applyAddOne(ctx, entity, [trait, value]);
    }
  } else if (
    typeof trait.target === 'number' &&
    hasRelationToTarget(ctx, trait.relation, entity, trait.target)
  ) {
    setRelationPairRecord(ctx, entity, trait, value, true);
  } else {
    // The relation call validates the target and builds the pair that carries the value.
    addRelationPair(ctx, entity, trait.relation(trait.target!, value), undefined);
  }
}
