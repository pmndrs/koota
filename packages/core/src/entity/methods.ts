import { assertsEnabled, warningsEnabled } from '../build-flags';
import { runCommand } from '../command/buffer';
import type { Subscriber } from '../hook/types';
import { isIdentifier } from '../identifier/identifier';
import { getIdentifierTarget, hasIdentifier } from '../identifier/lookup';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { subscribeTransition } from '../machine/hooks';
import type { Machine, TransitionSubscriber } from '../machine/types';
import { isRelationPair } from '../relation/relation';
import { getRelationPairRecord, setRelationPairRecord } from '../relation/pairs';
import { firstTargetInPages, hasTargetInPages } from '../relation/target-pages';
import type { Relation, RelationPair } from '../relation/types';
import { addTrait, applyUpsertTrait } from '../trait/add';
import { getTraitTargets, hasEntityRelationPair } from '../trait/has';
import {
  notifyChangeSubscribers,
  notifyTraitChanged,
  subscribeAdd,
  subscribeChange,
  subscribeRemove,
} from '../trait/hooks';
import { assertSetTrait, resolveSetTraitCallback, setTraitChanged } from '../trait/record';
import { removeTrait } from '../trait/remove';
import type { ConfigurableTrait, Trait, TraitHookInput, TraitInstance } from '../trait/types';
import { destroyEntity } from './destroy';
import { assertEntityAlive, isEntityAlive } from './entity-index';
import { getEntityGeneration, getEntityId } from './handle';
import { getEntityContext, sharedPageOwners } from './page-allocator';
import type { Entity, EntityMethods } from './types';

let installed = false;

// Keep pair dispatch out of the bytecode for repeated plain trait checks.
function hasPair(entity: Entity, pair: RelationPair | IdentifierPair) {
  if (isRelationPair(pair)) {
    if (pair.target === undefined)
      return hasEntityRelationPair(getEntityContext(entity), entity, pair);
    const def = pair.relation[$internal];
    return hasTargetInPages(def.sharedTargets, entity, pair.target, def.exclusive);
  }
  return hasIdentifier(getEntityContext(entity), entity, pair);
}

// Keep relation pair reads and writes out of entity.get and entity.set so plain traits stay small.
function getPair(entity: Entity, pair: RelationPair, out: Record<string, unknown> | undefined) {
  return getRelationPairRecord(getEntityContext(entity), entity, pair, out);
}

function setPair(entity: Entity, pair: RelationPair, value: any, triggerChanged?: boolean) {
  return setRelationPairRecord(getEntityContext(entity), entity, pair, value, triggerChanged);
}

/**
 * Puts the methods on Number.prototype, so entity.get(Position) works without the world at hand.
 * It runs when the first world that shares the allocator is created, so a program that only
 * creates isolated worlds never touches the prototype.
 */
export function installEntityMethods() {
  if (installed) return;
  installed = true;

  const methods = {
    add(this: Entity, ...traits: ConfigurableTrait[]) {
      addTrait(getEntityContext(this), this, traits);
    },

    upsert(this: Entity, trait: Trait | RelationPair, value: any) {
      const eid = getEntityId(this);
      const page = eid >>> 10;
      const ctx = sharedPageOwners[page]!;
      /* @cold */ if (assertsEnabled) assertEntityAlive(ctx, this);
      let instance: TraitInstance | undefined;
      if (
        ctx.deferDepth === 0 &&
        typeof trait === 'function' &&
        (instance = ctx.traitInstances[trait.id]) !== undefined &&
        instance.masks[page][(eid & 1023) << 2] & instance.bitflag
      ) {
        trait[$internal].set(eid, instance.store, value);
        notifyTraitChanged(ctx, this, instance);
      } else /* @cold */ {
        runCommand(ctx, applyUpsertTrait, this, trait, value);
      }
    },

    remove(this: Entity, ...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]) {
      const ctx = sharedPageOwners[getEntityId(this) >>> 10];
      // A released page has no owner. Its world was destroyed, so nothing is left to remove.
      if (ctx !== null) removeTrait(ctx, this, traits);
    },

    has(this: Entity, trait: Trait | RelationPair | Identifier | IdentifierPair) {
      /* @cold */ if (assertsEnabled) assertEntityAlive(getEntityContext(this), this);
      if (typeof trait !== 'function') return hasPair(this, trait);
      // An identifier reads the same mask slot as its backing trait.
      const eid = getEntityId(this);
      const mask = trait[$internal].sharedMask;
      return !!(mask.table[eid >>> 10][(eid & 1023) << 2] & mask.bit);
    },

    destroy(this: Entity) {
      const ctx = sharedPageOwners[getEntityId(this) >>> 10];
      // A released page has no owner. Its world was destroyed and the entity with it.
      if (ctx !== null) destroyEntity(ctx, this);
    },

    changed(this: Entity, trait: Trait) {
      return setTraitChanged(getEntityContext(this), this, trait);
    },

    get(this: Entity, trait: Trait | RelationPair, out?: Record<string, unknown>) {
      if (typeof trait !== 'function') return getPair(this, trait, out);
      const eid = getEntityId(this);
      const page = eid >>> 10;
      const ctx = sharedPageOwners[page]!;
      /* @cold */ if (assertsEnabled) assertEntityAlive(ctx, this);
      // The entity's own world holds every trait set in its shared mask.
      const traitCtx = trait[$internal];
      const mask = traitCtx.sharedMask;
      if (!(mask.table[page][(eid & 1023) << 2] & mask.bit)) return undefined;
      const store = ctx.traitInstances[trait.id]!.store;
      return out === undefined ? traitCtx.get(eid, store) : traitCtx.getInto(eid, store, out);
    },

    set(this: Entity, trait: Trait | RelationPair, value: any, triggerChanged?: boolean) {
      if (typeof trait !== 'function') return setPair(this, trait, value, triggerChanged);
      const eid = getEntityId(this);
      const ctx = sharedPageOwners[eid >>> 10]!;
      /* @cold */ if (assertsEnabled) assertSetTrait(ctx, this, trait);
      const data = ctx.traitInstances[trait.id]!;
      if (typeof value === 'function') {
        value = resolveSetTraitCallback(ctx, this, trait, value, data, eid);
      }
      trait[$internal].set(eid, data.store, value);
      data.version++;
      if (triggerChanged !== false && (data.reconcileWrite !== undefined || data.changeHook.count)) {
        notifyChangeSubscribers(ctx, this, data);
      }
    },

    onTransition(this: Entity, machine: Machine, callback: TransitionSubscriber) {
      return subscribeTransition(getEntityContext(this), machine, callback, this);
    },

    onAdd(this: Entity, input: TraitHookInput, callback: Subscriber<any>) {
      return subscribeAdd(getEntityContext(this), this, input, callback);
    },

    onRemove(this: Entity, input: TraitHookInput, callback: Subscriber<any>) {
      return subscribeRemove(getEntityContext(this), this, input, callback);
    },

    onChange(this: Entity, input: TraitHookInput, callback: Subscriber<any>) {
      return subscribeChange(getEntityContext(this), this, input, callback);
    },

    targetsFor(this: Entity, relation: Relation<any> | Identifier) {
      return getTraitTargets(getEntityContext(this), this, relation);
    },

    targetFor(this: Entity, relation: Relation<any> | Identifier) {
      if (isIdentifier(relation)) return getIdentifierTarget(getEntityContext(this), this, relation);
      if (assertsEnabled) assertEntityAlive(getEntityContext(this), this);
      return firstTargetInPages(relation[$internal].sharedTargets, this);
    },

    id(this: Entity) {
      return getEntityId(this);
    },

    generation(this: Entity) {
      return getEntityGeneration(this);
    },

    isAlive(this: Entity) {
      const owner = sharedPageOwners[getEntityId(this) >>> 10];
      return owner != null && isEntityAlive(owner.entityIndex, this);
    },
  } as EntityMethods;

  // Methods already there belong to another copy of koota. A realm has one Number.prototype, so
  // this copy takes them over and the entities of the earlier copy reach the wrong worlds.
  if (warningsEnabled && Object.hasOwn(Number.prototype, 'targetsFor')) {
    console.warn(
      'Koota: Entity methods are already installed, so more than one copy of koota is loaded. Entities of the earlier copy now reach the wrong worlds. Load one copy, or create the worlds of one of them with koota/isolated.'
    );
  }
  for (const key of Object.keys(methods) as (keyof EntityMethods)[]) {
    Object.defineProperty(Number.prototype, key, {
      value: methods[key],
      configurable: true,
      writable: true,
    });
  }
}
