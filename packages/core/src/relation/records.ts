import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { validateScopeMove } from '../identifier/scope';
import { $internal } from '../internal';
import { createInitializerReads } from '../storage/accessors';
import { isRequired } from '../storage/schema';
import type { Schema } from '../storage/types';
import { getTraitInstance } from '../trait/registry';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  createRelationTargetError,
  ensureRelationPage,
  getTargetIndex,
  isLiveRelationTarget,
} from './targets';
import type { Relation, RelationPair } from './types';

export function removePairRecordAt(
  store: any,
  type: string,
  eid: number,
  idx: number,
  lastIdx: number
): void {
  const p = eid >>> 10,
    o = eid & 1023;
  if (type === 'aos') {
    const arr = store[p]?.[o];
    if (arr) {
      if (idx !== lastIdx) arr[idx] = arr[lastIdx];
      arr.pop();
    }
  } else {
    for (const key in store) {
      const arr = store[key][p]?.[o];
      if (arr) {
        if (idx !== lastIdx) arr[idx] = arr[lastIdx];
        arr.pop();
      }
    }
  }
}

/** An exclusive pair owns a slot. A source with many targets reuses its list after it is destroyed. */
export function clearPairRecords(instance: TraitInstance, eid: number, exclusive: boolean) {
  const type = instance.trait[$internal].type;
  if (type === 'tag') return;
  const store = instance.store as any;
  const p = eid >>> 10,
    o = eid & 1023;
  if (type === 'aos') clearRecordSlot(store[p], o, exclusive);
  else for (const key in store) clearRecordSlot(store[key][p], o, exclusive);
}

function clearRecordSlot(page: any[] | undefined, offset: number, exclusive: boolean) {
  if (page === undefined) return;
  if (exclusive) page[offset] = undefined;
  else {
    const records = page[offset];
    if (records !== undefined) while (records.length !== 0) records.pop();
  }
}

export function setPairRecordAt(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  targetIndex: number,
  value: Record<string, unknown>
): void {
  const relationCtx = relation[$internal];
  const baseTrait = relationCtx.trait;
  const traitData = getTraitInstance(ctx.traitInstances, baseTrait);
  if (!traitData) return;
  traitData.version++;

  const store = traitData.store;
  const eid = getEntityId(entity);
  const p = eid >>> 10,
    o = eid & 1023;

  if (baseTrait[$internal].type === 'aos') {
    const page = ensureRelationPage(store as any[], p);
    if (relationCtx.exclusive) {
      page[o] = value;
    } else {
      (page[o] ??= [])[targetIndex] = value;
    }
    return;
  }

  const storeRec = store as Record<string, any[]>;
  const schema = traitData.schema as Record<string, unknown>;
  const exclusive = relationCtx.exclusive;
  for (const key in value) {
    writePairField(storeRec, schema, key, value[key], exclusive, p, o, targetIndex);
  }
}

/** Writes one field of a pair record. Tuples copy into the array the pair already holds. */
function writePairField(
  store: Record<string, any[]>,
  schema: Record<string, unknown>,
  key: string,
  field: unknown,
  exclusive: boolean,
  p: number,
  o: number,
  targetIndex: number
) {
  const kPage = ensureRelationPage(store[key], p);
  const slots: unknown[] = exclusive ? kPage : (kPage[o] ??= []);
  const slot = exclusive ? o : targetIndex;
  if (!Array.isArray(schema[key])) {
    slots[slot] = field;
    return;
  }
  // Each pair keeps one array per tuple. Writes copy into it, so it never aliases the caller's array.
  const stored = slots[slot] as unknown[] | undefined;
  if (stored === undefined) slots[slot] = Array.from(field as ArrayLike<unknown>);
  else for (let i = 0; i < stored.length; i++) stored[i] = (field as ArrayLike<unknown>)[i];
}

/**
 * Asserts that params carry every value the store requires by calling the marker of a missing
 * one. Runs before the pair is granted, so a failed add leaves the entity without the pair.
 */
export function assertPairRecordParams(
  schema: Schema,
  params: Record<string, unknown> | undefined
): void {
  // A required store is the marker itself.
  if (typeof schema === 'function') {
    if (params === undefined) schema();
    return;
  }
  const fields = schema as Record<string, unknown>;
  for (const key in fields) {
    if (isRequired(fields[key]) && (params === undefined || !(key in params))) {
      (fields[key] as () => void)();
    }
  }
}

/** Required objects retain their identity. A factory owns the object it returns. */
/* @inline */
function createPairObject(traitData: TraitInstance, params: Record<string, unknown> | undefined) {
  if (traitData.trait[$internal].required) return params!;
  const record = (traitData.schema as () => Record<string, unknown>)();
  if (params !== undefined) Object.assign(record, params);
  return record;
}

const scopedFieldWriters = new WeakMap<Trait, typeof writeScopedObject>();

/** Reject an occupied scope before running user code, then check again before writing its record. */
export function prepareScopedPair(
  ctx: WorldContext,
  relation: Relation,
  entity: Entity,
  target: Entity | undefined,
  instance: TraitInstance,
  params: Record<string, unknown> | undefined
): boolean {
  if (!validateScopeMove(ctx, relation, entity, target)) return false;
  const type = instance.trait[$internal].type;
  if (target === undefined || type === 'tag') return true;
  const version = instance.version;
  if (type === 'aos')
    return writeScopedObject(ctx, relation, entity, target, instance, params, version);
  let write = scopedFieldWriters.get(instance.trait);
  if (write === undefined) {
    write = createScopedFieldWriter(instance);
    scopedFieldWriters.set(instance.trait, write);
  }
  return write(ctx, relation, entity, target, instance, params, version);
}

function writeScopedObject(
  ctx: WorldContext,
  relation: Relation,
  entity: Entity,
  target: Entity,
  instance: TraitInstance,
  params: Record<string, unknown> | undefined,
  version: number
) {
  const record = createPairObject(instance, params);
  if (!canWriteScopedRecord(ctx, relation, entity, target, instance, version)) return false;
  const eid = getEntityId(entity);
  ensureRelationPage(instance.store as any[], eid >>> 10)[eid & 1023] = record;
  return true;
}

/** A changed scope edge invalidates the earlier key check. */
function canWriteScopedRecord(
  ctx: WorldContext,
  relation: Relation,
  entity: Entity,
  target: Entity,
  instance: TraitInstance,
  version: number
) {
  return instance.version === version || validateScopeMove(ctx, relation, entity, target);
}

/** Locals keep nested initializers independent without allocating a staging record per move. */
function createScopedFieldWriter(instance: TraitInstance): typeof writeScopedObject {
  const keys = Object.keys(instance.store);
  const writes = keys.map((key, i) => `(store[${JSON.stringify(key)}][p] ??= [])[o] = v${i};`);
  return compileFunction(
    'schema',
    'canWrite',
    'getEntityId',
    `
    return function (ctx, relation, entity, target, instance, value, version) {
      ${createInitializerReads(instance.schema, keys)}
      if (!canWrite(ctx, relation, entity, target, instance, version)) return false;
      const eid = getEntityId(entity), p = eid >>> 10, o = eid & 1023, store = instance.store;
      ${writes.join('\n')}
      return true;
    }
  `
  )(instance.schema, canWriteScopedRecord, getEntityId);
}

/**
 * Fills a new pair's record from the schema defaults and the given params. SoA fields are
 * resolved one at a time so no defaults object is built. Tag relations store nothing.
 */
export function initPairRecord(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  traitData: TraitInstance,
  targetIndex: number,
  params: Record<string, unknown> | undefined
): void {
  const traitCtx = traitData.trait[$internal];
  const type = traitCtx.type;
  if (type === 'tag') return;
  if (type === 'aos') {
    setPairRecordAt(ctx, entity, relation, targetIndex, createPairObject(traitData, params));
    return;
  }

  traitData.version++;
  const store = traitData.store as Record<string, any[]>;
  const schema = traitData.schema as Record<string, unknown>;
  const exclusive = relation[$internal].exclusive;
  const eid = getEntityId(entity);
  const p = eid >>> 10,
    o = eid & 1023;
  for (const key in schema) {
    let field: unknown;
    if (params !== undefined && key in params) field = params[key];
    else if (typeof schema[key] === 'function') field = (schema[key] as () => unknown)();
    else field = schema[key];
    writePairField(store, schema, key, field, exclusive, p, o, targetIndex);
  }
}

/**
 * Makes the record of a new entity's pair before the pair exists. Returns false when the target is
 * refused. A failure leaves no record.
 */
export function preparePairRecord(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  { relation, target, params }: RelationPair,
  index: number
): boolean {
  if (!isLiveRelationTarget(ctx, target)) {
    if (assertsEnabled) throw createRelationTargetError(ctx, target);
    return false;
  }
  const { type, required } = instance.context;
  if (type === 'tag') return true;
  if (assertsEnabled && required) assertPairRecordParams(instance.trait.schema, params);
  try {
    initPairRecord(ctx, entity, relation, instance, index, params);
  } catch (error) {
    clearPairRecords(instance, getEntityId(entity), relation[$internal].exclusive);
    throw error;
  }
  return true;
}

export function setPairRecord(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  target: Entity,
  value: Record<string, unknown>
): void {
  const targetIndex = getTargetIndex(ctx, relation, entity, target);
  if (targetIndex === -1) return;
  setPairRecordAt(ctx, entity, relation, targetIndex, value);
}

export function getPairRecord(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  target: Entity,
  out?: Record<string, unknown>
): unknown {
  const baseTrait = relation[$internal].trait;
  const traitCtx = baseTrait[$internal];
  // A relation without a store is a tag underneath, so its pairs have no record.
  if (traitCtx.type === 'tag') return undefined;

  const traitData = getTraitInstance(ctx.traitInstances, baseTrait);
  if (!traitData) return undefined;

  const targetIndex = getTargetIndex(ctx, relation, entity, target);
  if (targetIndex === -1) return undefined;

  const store = traitData.store;
  const eid = getEntityId(entity);
  const p = eid >>> 10,
    o = eid & 1023;
  const relationCtx = relation[$internal];

  if (traitCtx.type === 'aos') {
    const page = (store as any[])[p];
    if (!page) return undefined;
    if (relationCtx.exclusive) {
      return page[o];
    } else {
      return page[o]?.[targetIndex];
    }
  } else {
    const result: Record<string, unknown> = out ?? {};
    const storeRecord = store as Record<string, any[]>;
    const schema = traitData.schema as Record<string, unknown>;
    for (const key in storeRecord) {
      const kPage = storeRecord[key][p];
      if (!kPage) continue;
      const field = relationCtx.exclusive
        ? kPage[o]
        : (kPage[o] as unknown[] | undefined)?.[targetIndex];
      if (!Array.isArray(schema[key])) {
        result[key] = field;
      } else if (out) {
        // With out, tuples are copied into the arrays it already holds.
        const into = out[key] as unknown[];
        for (let i = 0; i < into.length; i++) into[i] = (field as unknown[])[i];
      } else {
        result[key] = (field as unknown[]).slice();
      }
    }
    return result;
  }
}
