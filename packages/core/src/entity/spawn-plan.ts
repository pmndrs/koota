import { resolveTraitPlacement } from '../archetype/trait-placement';
import type { TraitPlacement } from '../archetype/types';
import { assertsEnabled } from '../build-flags';
import { $internal } from '../internal';
import { selectMachineState } from '../machine/transitions';
import { createRelationTargetError, isLiveRelationTarget } from '../relation/targets';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';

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
};

/** The plans of one world. A later plan replaces the one in the slot its hash picks. */
export type SpawnPlans = {
  last: SpawnPlan | undefined;
  /** The length is a power of two. */
  slots: (SpawnPlan | undefined)[];
  /** The layout of the archetype graph the plans were made for. */
  layout: number;
};

export function createSpawnPlans(): SpawnPlans {
  return { last: undefined, slots: new Array(256).fill(undefined), layout: 0 };
}

/** The trait a config names, bare or with a value. A pair names the trait behind it. */
function namedTrait(config: ConfigurableTrait): Trait {
  if (typeof config === 'function') return config as Trait;
  if (Array.isArray(config)) return config[0] as Trait;
  return isRelationPair(config)
    ? config.relation[$internal].trait
    : config.identifier[$internal].trait;
}

/* A call of its own, so matching a list of plain traits stays small enough to inline. */
function namesPair(config: ConfigurableTrait, trait: Trait): boolean {
  return typeof config !== 'function' && namedTrait(config) === trait;
}

/** Match the whole list before reading any values. A tuple can supply its value with a getter. */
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
    if (Array.isArray(config) ? config[0] !== named[i] : !namesPair(config, named[i])) return false;
  }
  return true;
}

/** The plan for a list of configs. A list that repeats itself is reduced in place first. */
export /* @inline */ function getSpawnPlan(
  ctx: WorldContext,
  configs: ConfigurableTrait[]
): SpawnPlan {
  const plans = ctx.spawnPlans;
  return plans.layout === ctx.archetypes.layout && matchesSpawnPlan(plans.last, configs)
    ? plans.last
    : findSpawnPlan(ctx, configs);
}

function findSpawnPlan(ctx: WorldContext, configs: ConfigurableTrait[]): SpawnPlan {
  const plans = ctx.spawnPlans;
  if (plans.layout !== ctx.archetypes.layout) {
    plans.slots.fill(undefined);
    plans.layout = ctx.archetypes.layout;
  }
  for (;;) {
    let hash = configs.length;
    for (let i = 0; i < configs.length; i++) {
      hash = (Math.imul(hash, 31) + namedTrait(configs[i]).id) | 0;
    }
    const slot = hash & (plans.slots.length - 1);
    let plan = plans.slots[slot];
    if (matchesSpawnPlan(plan, configs)) return (plans.last = plan);

    const named = configs.map(namedTrait);
    if (named.some((trait, i) => repeatsTrait(named, trait, i))) {
      reduceConfigs(ctx, configs);
      continue;
    }
    plan = createSpawnPlan(ctx, named);
    // A registration hook can change the list it is called for.
    if (matchesSpawnPlan(plan, configs)) return (plans.last = plans.slots[slot] = plan);
  }
}

/** An entity holds a trait once, and one state of a machine. Only a relation can repeat. */
function repeatsTrait(named: Trait[], trait: Trait, index: number): boolean {
  const { relation, machine } = trait[$internal];
  if (relation !== null && !relation[$internal].exclusive) return false;
  for (let i = 0; i < index; i++) {
    if (named[i] === trait) return true;
    if (machine !== undefined && named[i][$internal].machine === machine) return true;
  }
  return false;
}

/**
 * Reduces a list to what the entity ends up with, so a plan never deals with repeats. The first
 * value of a plain trait stays. A later key or live exclusive target takes the place of the first.
 * A named state stands in for its machine.
 */
function reduceConfigs(ctx: WorldContext, configs: ConfigurableTrait[]) {
  const kept: ConfigurableTrait[] = [];
  const owners: Trait[] = [];
  for (let config of configs) {
    let owner = namedTrait(config);
    const { relation, identifier, machine } = owner[$internal];
    if (machine !== undefined) {
      owner = machine.trait;
      config = (selectMachineState(machine, configs) as ConfigurableTrait) ?? config;
    }
    if (relation !== null) {
      const target = (config as RelationPair).target;
      if (!isLiveRelationTarget(ctx, target)) {
        if (assertsEnabled) throw createRelationTargetError(ctx, target);
        continue;
      }
    }
    const repeats = relation === null || relation[$internal].exclusive;
    const index = repeats ? owners.indexOf(owner) : -1;
    if (index === -1) {
      kept.push(config);
      owners.push(owner);
    } else if (relation !== null) {
      // A pair named again with the same target keeps its first record.
      const { target } = config as RelationPair;
      if ((kept[index] as RelationPair).target !== target) kept[index] = config;
    } else if (identifier !== undefined) kept[index] = config;
  }
  for (let i = 0; i < kept.length; i++) configs[i] = kept[i];
  while (configs.length > kept.length) configs.pop();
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
  return { named, instances, archetype, write, parts, partIndices };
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
