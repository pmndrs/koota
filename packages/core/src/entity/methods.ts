import { readArchetypeId } from '../archetype/row-table';
import { sharedRows } from '../archetype/space';
import { assertsEnabled, warningsEnabled } from '../build-flags';
import type { Subscriber } from '../hook/types';
import { isIdentifier } from '../identifier/identifier';
import { getIdentifierTarget, hasIdentifier } from '../identifier/lookup';
import type { Identifier, IdentifierPair } from '../identifier/types';
import {
  $held,
  $internal,
  $movedRead,
  $movedSparse,
  $movedWrite,
  $read,
  $sparse,
  $write,
} from '../internal';
import { subscribeTransition } from '../machine/hooks';
import type { Machine, TransitionSubscriber } from '../machine/types';
import { isRelationPair } from '../relation/relation';
import { firstTargetInPages, hasTargetInPages } from '../relation/target-pages';
import type { Relation, RelationPair } from '../relation/types';
import { resolveSharedSetValue } from '../storage/entity-access';
import type { EntityAccess } from '../storage/types';
import { addManyTraits, addOneTrait, attachEntityTrait, upsertTrait } from '../trait/add';
import { getTraitTargets, hasEntityRelationPair } from '../trait/has';
import {
  notifyChangeSubscribers,
  subscribeAdd,
  subscribeChange,
  subscribeRemove,
} from '../trait/hooks';
import { getTrait, setTrait, setTraitChanged } from '../trait/record';
import { detachEntityTrait, removeManyTraits, removeOneTrait } from '../trait/remove';
import type { ConfigurableTrait, Trait, TraitHookInput } from '../trait/types';
import { destroyEntity } from './destroy';
import { assertEntityAllocated, isEntityAlive } from './entity-index';
import { getEntityGeneration, getEntityId } from './handle';
import { getEntityContext, sharedPageOwners } from './page-allocator';
import type { Entity, EntityMethods } from './types';

let installed = false;

// The general form of each read and write finds the entity's world and handles every kind of
// trait. It is kept out of the methods, so a method holds only the short path for a trait's own
// record and a caller that uses several of them can still inline them all. A pair with a target
// needs no world. It is read from the target pages that worlds with entity methods share.
function hasPair(entity: Entity, pair: RelationPair | IdentifierPair) {
  if (isRelationPair(pair)) {
    if (pair.target === undefined)
      return hasEntityRelationPair(getEntityContext(entity), entity, pair);
    const def = pair.relation[$internal];
    return hasTargetInPages(def.sharedTargets, entity, pair.target, def.exclusive);
  }
  return hasIdentifier(getEntityContext(entity), entity, pair);
}

function getWithWorld(
  entity: Entity,
  trait: Trait | RelationPair,
  out: Record<string, unknown> | undefined
) {
  return getTrait(getEntityContext(entity), entity, trait, out);
}

function setWithWorld(
  entity: Entity,
  trait: Trait | RelationPair,
  value: unknown,
  triggerChanged: boolean | undefined
) {
  setTrait(getEntityContext(entity), entity, trait, value, triggerChanged);
}

/**
 * The calls with several traits take them as a rest parameter of their own. A method that
 * handed its array on would build it on every call, once any call had come this way.
 */
function addManyEntityTraits(entity: Entity, ...traits: ConfigurableTrait[]) {
  addManyTraits(getEntityContext(entity), entity, traits);
}

function removeManyEntityTraits(
  entity: Entity,
  ...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  const ctx = sharedPageOwners[getEntityId(entity) >>> 10];
  // A released page has no owner. Its world was destroyed, so nothing is left to remove.
  if (ctx !== null) removeManyTraits(ctx, entity, traits);
}

function targetForIdentifier(entity: Entity, identifier: Identifier) {
  return getIdentifierTarget(getEntityContext(entity), entity, identifier);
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
      // One sparse trait calls attachEntityTrait directly so callers only inline the sparse path.
      if (traits.length === 1) {
        const config = traits[0];
        if (!assertsEnabled) {
          const bare = typeof config === 'function';
          const trait = bare
            ? (config as Trait)
            : Array.isArray(config)
              ? (config[0] as Trait)
              : undefined;
          if (
            trait !== undefined &&
            ((trait as EntityAccess)[$movedSparse] === true ||
              (trait as EntityAccess)[$sparse] !== undefined)
          ) {
            attachEntityTrait(
              this,
              trait,
              bare ? undefined : (config as [Trait, unknown])[1],
              config
            );
            return;
          }
        }
        addOneTrait(getEntityContext(this), this, config);
        return;
      }
      addManyEntityTraits(this, ...traits);
    },

    upsert(this: Entity, trait: Trait | RelationPair, value: any) {
      upsertTrait(getEntityContext(this), this, trait, value);
    },

    remove(this: Entity, ...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]) {
      if (traits.length === 1) {
        const trait = traits[0];
        if (
          !assertsEnabled &&
          typeof trait === 'function' &&
          ((trait as EntityAccess)[$movedSparse] === true ||
            (trait as EntityAccess)[$sparse] !== undefined)
        ) {
          detachEntityTrait(this, trait as Trait);
          return;
        }
        const ctx = sharedPageOwners[getEntityId(this) >>> 10];
        if (ctx !== null) removeOneTrait(ctx, this, trait);
        return;
      }
      removeManyEntityTraits(this, ...traits);
    },

    has(this: Entity, trait: Trait | RelationPair | Identifier | IdentifierPair) {
      /* @cold */ if (assertsEnabled) assertEntityAllocated(getEntityContext(this), this);
      if (typeof trait !== 'function') return hasPair(this, trait);
      const page = (this << 8) >>> 18;
      // A table trait holds its archetype list on $held and has no $movedSparse. Born-sparse
      // traits have $held === undefined and a trait some world stores by entity id carries
      // $movedSparse, so V8 constant-folds all three cases without a mutable length load.
      const held = (trait as EntityAccess)[$held];
      if (held !== undefined && (trait as EntityAccess)[$movedSparse] !== true) {
        return held[readArchetypeId(sharedRows, getEntityId(this))] === true;
      }
      // An identifier reads the same mask slot as its backing trait.
      const mask = trait[$internal].sharedMask;
      const byEntity = (mask.table[page][(this << 22) >>> 20] & mask.bit) !== 0;
      // An entity can hold the trait in its row only while some world keeps the trait in tables.
      if (byEntity || held === undefined || mask.tables === 0) return byEntity;
      return held[readArchetypeId(sharedRows, getEntityId(this))] === true;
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
      // A trait's record is read by entity id alone, from storage every world with entity
      // methods shares. A trait some world stores by entity id is read there first. Its reader
      // tests the entity's mask and misses when the entity's world keeps the trait in tables.
      // Two-branch dispatch avoids a Phi node so V8 constant-folds both M1 and M2.
      if (!assertsEnabled) {
        const moved = (trait as EntityAccess)[$movedRead];
        if (moved !== undefined) {
          const record = moved(getEntityId(this), out);
          if (record !== undefined) return record;
        }
        const read = (trait as EntityAccess)[$read];
        if (read !== undefined) return read(getEntityId(this), out);
      }
      return getWithWorld(this, trait, out);
    },

    set(this: Entity, trait: Trait | RelationPair, value: any, triggerChanged?: boolean) {
      // A trait's record is written by entity id alone, to storage every world with entity
      // methods shares. The world is only found for the trait's revision and for whoever observes
      // its changes.
      if (!assertsEnabled) {
        const write = (trait as EntityAccess)[$write];
        if (write !== undefined) {
          const eid = getEntityId(this);
          const ctx = sharedPageOwners[eid >>> 10];
          const data = ctx === null ? undefined : ctx.traitInstances[(trait as Trait).id];
          // A world that is gone or never held the trait has no record to write.
          if (data === undefined) return;
          const next =
            typeof value === 'function'
              ? resolveSharedSetValue(trait as EntityAccess, eid, data.splits, value)
              : value;
          // A move preserves the first writer and may happen inside the callback.
          const moved = (trait as EntityAccess)[$movedWrite];
          if (moved !== undefined && !data.splits) moved(eid, next);
          else write(eid, next);
          data.version++;
          if (triggerChanged !== false && data.watched) {
            notifyChangeSubscribers(ctx!, this, data, undefined);
          }
          return;
        }
      }
      setWithWorld(this, trait, value, triggerChanged);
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
      if (isIdentifier(relation)) return targetForIdentifier(this, relation);
      if (assertsEnabled) assertEntityAllocated(getEntityContext(this), this);
      const { sharedTargets, exclusive } = relation[$internal];
      return firstTargetInPages(sharedTargets, this, exclusive);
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
