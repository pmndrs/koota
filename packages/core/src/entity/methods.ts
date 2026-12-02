import { assertsEnabled, warningsEnabled } from '../build-flags';
import { isIdentifier } from '../identifier/identifier';
import { getIdentifierTarget, hasIdentifier } from '../identifier/ownership';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $held, $internal, $read, $write } from '../internal';
import { subscribeTransition } from '../machine/hooks';
import type { Machine, TransitionSubscriber } from '../machine/types';
import { isRelationPair } from '../relation/relation';
import { firstTargetInPages, hasTargetInPages } from '../relation/target-pages';
import type { Relation, RelationPair } from '../relation/types';
import type { EntityAccess } from '../storage/types';
import { notifyTraitChanged, subscribeAdd, subscribeChange, subscribeRemove } from '../trait/hooks';
import {
  addTrait,
  hasEntityRelationPair,
  getTraitTargets,
  removeTrait,
  resolveSetTraitCallback,
  setTraitChanged,
} from '../trait/ops';
import type {
  ConfigurableTrait,
  Subscriber,
  Trait,
  TraitHookInput,
  TraitInstance,
} from '../trait/types';
import { destroyEntity } from './entity';
import { assertEntityAlive, isEntityAlive } from './entity-index';
import { getEntityGeneration, getEntityId } from './handle';
import { readArchetypeId } from '../archetype/row-pages';
import { sharedRows } from '../archetype/space';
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
  triggerChanged: boolean
) {
  setTrait(getEntityContext(entity), entity, trait, value, triggerChanged);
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
      // One plain trait goes to the add its trait carries, which is written for its storage.
      if (traits.length === 1 && !assertsEnabled) {
        const config = traits[0];
        const trait =
          typeof config === 'function' ? config : Array.isArray(config) ? config[0] : undefined;
        const attach = trait === undefined ? undefined : (trait as Trait)[$internal].attach;
        if (attach !== undefined) {
          attach(this, config);
          return;
        }
      }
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
      if (traits.length === 1 && !assertsEnabled) {
        const trait = traits[0];
        const detach = typeof trait === 'function' ? (trait as Trait)[$internal].detach : undefined;
        if (detach !== undefined) {
          detach(this, trait as Trait);
          return;
        }
      }
      const ctx = sharedPageOwners[getEntityId(this) >>> 10];
      // A released page has no owner. Its world was destroyed, so nothing is left to remove.
      if (ctx !== null) removeTrait(ctx, this, traits);
    },

    has(this: Entity, trait: Trait | RelationPair | Identifier | IdentifierPair) {
      if (assertsEnabled) assertEntityAlive(getEntityContext(this), this);
      if (typeof trait !== 'function') return hasPair(this, trait);
      const eid = getEntityId(this);
      // A table trait is held when the archetype of the entity's row holds it. The space every
      // world with entity methods shares keeps both, so no world is looked up. Comparing with
      // true hands the caller a plain condition. A bare list element would have to be converted
      // to one first.
      const held = (trait as EntityAccess)[$held];
      if (held !== undefined && held[readArchetypeId(sharedRows, eid)] === true) return true;
      // An identifier reads the same mask slot as its backing trait.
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
      // A trait's record is read by entity id alone, from storage every world with entity
      // methods shares. Its reader makes a record or fills the one given.
      const read = (trait as EntityAccess)[$read];
      if (read !== undefined && !assertsEnabled) return read(getEntityId(this), out);
      return getWithWorld(this, trait, out);
    },

    set(this: Entity, trait: Trait | RelationPair, value: any, triggerChanged = true) {
      // A trait's record is written by entity id alone, to storage every world with entity
      // methods shares. The world is only found for the trait's revision and for whoever observes
      // its changes.
      const write = (trait as EntityAccess)[$write];
      if (write !== undefined && !assertsEnabled && typeof value !== 'function') {
        const eid = getEntityId(this);
        const ctx = sharedPageOwners[eid >>> 10];
        const data = ctx === null ? undefined : ctx.traitInstances[(trait as Trait).id];
        if (data === undefined) return;
        write(eid, value);
        if (triggerChanged) notifyTraitChanged(ctx!, this, data);
        else data.version++;
        return;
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
