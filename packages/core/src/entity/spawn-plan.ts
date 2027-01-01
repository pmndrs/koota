import { resolveTraitPlacement } from '../archetype/trait-placement';
import type { PlacementCheck, TraitPlacement } from '../archetype/types';
import { assertsEnabled } from '../build-flags';
import { findIdentifierOwners } from '../identifier/ownership';
import type { takeIdentifier } from '../identifier/ownership';
import type { IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { createRelationTargetError, isLiveRelationTarget } from '../relation/targets';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { Entity } from './types';

/**
 * How a new entity gets what its spawn names. The world works a plan out once for each ordered
 * list of traits, pairs and states, and every spawn that names the same list follows it with
 * values of its own. The plain traits come first, placed together in one row, and each part after
 * them is placed by the domain that owns it.
 */
export type SpawnPlan = TraitPlacement & {
  /** The trait behind each thing the spawn names, in order. */
  named: Trait[];
  /** In the order they are committed. Undefined when the spawn only names plain traits. */
  parts: SpawnPart[] | undefined;
  /** Where the spawn names each part. */
  partIndices: number[];
  /** Undefined when the spawn names no key. */
  check: PlacementCheck | undefined;
  /**
   * The watched queries an entity spawned with it is in, as of the listener revision beside them.
   * See getWatchers.
   */
  watcherSlots: number[] | null;
  watchersAt: number;
};

/** A relation pair, an identifier key or a machine state. */
export type SpawnPart = {
  instance: TraitInstance;
  /** Where its config sits once the parts are gathered behind the plain traits. */
  slot: number;
  /** Its place among the pairs of the same relation. */
  position: number;
  /** The slot of the parent that scopes a key, or -1 for a key in the root scope. */
  scopeSlot: number;
  /** How many plain traits subscribers hear of before the part. */
  traitsBefore: number;
  /** What takes the key of a part that is one. Its identifier gives it. */
  take: typeof takeIdentifier | undefined;
};

/** The plans of one world. A later plan replaces the one in the slot its hash picks. */
export type SpawnPlans = {
  last: SpawnPlan | undefined;
  /** The length is a power of two. */
  slots: (SpawnPlan | undefined)[];
  /** The spawns the Vite plugin found that ran in this world, by site. See entity/spawner.ts. */
  spawners: (((ctx: WorldContext, ...values: unknown[]) => Entity) | false | undefined)[];
};

export function createSpawnPlans(): SpawnPlans {
  return { last: undefined, slots: new Array(256).fill(undefined), spawners: [] };
}

/** Forgets every plan, for when the archetypes they lead to are out of date. */
export function clearSpawnPlans(plans: SpawnPlans) {
  plans.last = undefined;
  plans.slots.fill(undefined);
  plans.spawners.fill(undefined);
}

/** The trait a config names, bare or with a value. A pair names the trait behind it. */
function namedTrait(config: ConfigurableTrait): Trait {
  if (typeof config === 'function') return config as Trait;
  if (Array.isArray(config)) return config[0] as Trait;
  return isRelationPair(config)
    ? config.relation[$internal].trait
    : config.identifier[$internal].trait;
}

/**
 * Match the whole list before reading any values. A tuple can supply its value with a getter. The
 * loop is left at the first pair, because it only unrolls while it deals with plain traits alone.
 */
function matchesSpawnPlan(
  plan: SpawnPlan | undefined,
  configs: ConfigurableTrait[]
): plan is SpawnPlan {
  if (plan === undefined) return false;
  const named = plan.named;
  if (named.length !== configs.length) return false;
  for (let i = 0; i < named.length; i++) {
    const config = configs[i];
    if (named[i] === config) continue;
    if (!Array.isArray(config) || config[0] !== named[i]) {
      return plan.parts !== undefined && namesFrom(i, named, configs);
    }
  }
  return true;
}

/** Whether the configs from an index on name the same traits, pairs included. */
function namesFrom(index: number, named: Trait[], configs: ConfigurableTrait[]): boolean {
  for (let i = index; i < named.length; i++) {
    if (namedTrait(configs[i]) !== named[i]) return false;
  }
  return true;
}

/** The plan for a list of configs. A list that repeats itself is reduced in place first. */
export /* @inline */ function getSpawnPlan(
  ctx: WorldContext,
  configs: ConfigurableTrait[]
): SpawnPlan {
  const last = ctx.spawnPlans.last;
  return matchesSpawnPlan(last, configs) ? last : findSpawnPlan(ctx, configs);
}

/* Spawns that take turns come here for a plan the world knows, so this path allocates nothing. */
function findSpawnPlan(ctx: WorldContext, configs: ConfigurableTrait[]): SpawnPlan {
  const plans = ctx.spawnPlans;
  let hash = configs.length;
  for (let i = 0; i < configs.length; i++) {
    hash = (Math.imul(hash, 31) + namedTrait(configs[i]).id) | 0;
  }
  const slot = hash & (plans.slots.length - 1);
  const plan = plans.slots[slot];
  return matchesSpawnPlan(plan, configs) ? (plans.last = plan) : addSpawnPlan(ctx, configs, slot);
}

function addSpawnPlan(ctx: WorldContext, configs: ConfigurableTrait[], slot: number): SpawnPlan {
  for (let i = 1; i < configs.length; i++) {
    if (findRepeated(configs, i, configs[i]) === -1) continue;
    reduceConfigs(ctx, configs);
    return getSpawnPlan(ctx, configs);
  }
  const plan = createSpawnPlan(ctx, configs.map(namedTrait));
  // A registration hook can change the list it is called for.
  if (!matchesSpawnPlan(plan, configs)) return getSpawnPlan(ctx, configs);
  const plans = ctx.spawnPlans;
  return (plans.last = plans.slots[slot] = plan);
}

/**
 * Finds what a config repeats among those before the end given, or -1. An entity holds a trait
 * once, and one state of a machine. Only a relation with many targets can be named again.
 */
function findRepeated(configs: ConfigurableTrait[], end: number, config: ConfigurableTrait) {
  const trait = namedTrait(config);
  const { relation, machine } = trait[$internal];
  if (relation !== null && !relation[$internal].exclusive) return -1;
  for (let i = 0; i < end; i++) {
    const earlier = namedTrait(configs[i]);
    if (earlier === trait) return i;
    if (machine !== undefined && earlier[$internal].machine === machine) return i;
  }
  return -1;
}

/**
 * Reduces a list in place to what the entity ends up with, so a plan never deals with repeats. The
 * first value of a plain trait stays. A later key or live exclusive target takes the place of the
 * first. A named state stands in for its machine.
 */
function reduceConfigs(ctx: WorldContext, configs: ConfigurableTrait[]) {
  let count = 0;
  for (let i = 0; i < configs.length; i++) {
    let config = configs[i];
    const { relation, identifier, machine } = namedTrait(config)[$internal];
    if (relation !== null) {
      const target = (config as RelationPair).target;
      if (!isLiveRelationTarget(ctx, target)) {
        if (assertsEnabled) throw createRelationTargetError(ctx, target);
        continue;
      }
    }
    const index = findRepeated(configs, count, config);
    if (index === -1) {
      if (machine !== undefined) {
        config = (machine.select(machine, configs) as ConfigurableTrait) ?? config;
      }
      configs[count++] = config;
    } else if (relation !== null) {
      // A pair named again with the same target keeps its first record.
      const target = (configs[index] as RelationPair).target;
      if (target !== (config as RelationPair).target) configs[index] = config;
    } else if (identifier !== undefined) configs[index] = config;
  }
  while (configs.length > count) configs.pop();
}

function createSpawnPlan(ctx: WorldContext, named: Trait[]): SpawnPlan {
  // Registration hooks can replace instances, so they are read once every trait is registered.
  for (const trait of named) {
    const machine = trait[$internal].machine;
    if (machine !== undefined) ensureTraitInstance(ctx, machine.trait);
    ensureTraitInstance(ctx, heldTrait(trait));
  }
  const instances: TraitInstance[] = [];
  const partIndices: number[] = [];
  for (let i = 0; i < named.length; i++) {
    if (named[i][$internal].kind !== 'trait') partIndices.push(i);
    else instances.push(getTraitInstance(ctx.traitInstances, named[i])!);
  }
  const { archetype, write } = resolveTraitPlacement(ctx.archetypes, instances);
  const parts = partIndices.length === 0 ? undefined : planParts(ctx, named, partIndices);
  const check = parts === undefined ? undefined : createKeyCheck(ctx, parts);
  return {
    named,
    instances,
    archetype,
    write,
    parts,
    partIndices,
    check,
    watcherSlots: null,
    watchersAt: -1,
  };
}

/**
 * Any value a spawn reads can run a function that takes one of its keys, so the keys are checked
 * after all of them. A key that is refused without an error is left out of the list.
 */
function createKeyCheck(ctx: WorldContext, parts: SpawnPart[]): PlacementCheck | undefined {
  const keys = parts.filter(({ instance }) => instance.identifier !== undefined);
  if (keys.length === 0) return undefined;
  return (entity, configs) => {
    for (let i = 0; i < keys.length; i++) {
      const { instance, slot, scopeSlot } = keys[i];
      const pair = configs[slot] as IdentifierPair;
      const owners = findIdentifierOwners(instance.identifier!, getScope(configs, scopeSlot));
      const { canClaim } = instance.context.identifier![$internal];
      if (canClaim(ctx, entity, pair, owners?.get(pair.target))) continue;
      (configs as unknown[])[slot] = undefined;
    }
  };
}

/** The parent that scopes a key, or undefined for a key in the root scope. */
export /* @inline */ function getScope(
  configs: ConfigurableTrait[],
  slot: number
): Entity | undefined {
  if (slot === -1) return undefined;
  return (configs[slot] as RelationPair | undefined)?.target as Entity | undefined;
}

/** A machine named without a state starts in its initial one. */
function heldTrait(trait: Trait): Trait {
  const machine = trait[$internal].machine;
  return machine !== undefined && trait === machine.trait ? machine.initial : trait;
}

function planParts(ctx: WorldContext, named: Trait[], partIndices: number[]): SpawnPart[] {
  const traitCount = named.length - partIndices.length;
  const parts: SpawnPart[] = [];
  partIndices.forEach((index, i) => {
    const instance = getTraitInstance(ctx.traitInstances, heldTrait(named[index]))!;
    parts.push({
      instance,
      slot: traitCount + i,
      position: parts.filter((part) => part.instance === instance).length,
      scopeSlot: -1,
      traitsBefore: index - i,
      take: instance.context.identifier?.[$internal].take,
    });
  });
  // The edge to a parent is committed before the keys it scopes.
  for (const key of parts.slice()) {
    const scope = key.instance.trait[$internal].identifier?.[$internal].scope;
    const parent = parts.find(({ instance }) => instance.trait === scope?.[$internal].trait);
    if (parent === undefined) continue;
    key.scopeSlot = parent.slot;
    const from = parts.indexOf(parent);
    const to = parts.indexOf(key);
    if (from < to) continue;
    parts.splice(from, 1);
    parts.splice(to, 0, parent);
    parent.traitsBefore = key.traitsBefore;
  }
  return parts;
}
