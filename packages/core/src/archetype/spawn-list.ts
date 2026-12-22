import { $internal } from '../internal';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { stepArchetype } from './graph';
import { createSpawnWriter } from './spawn-writer';
import type { ArchetypeGraph, SpawnList } from './types';

/** The trait a config names, bare or with a value. Pairs and identifiers name none. */
/* @inline @pure */ function namedTrait(config: ConfigurableTrait): Trait | undefined {
  return typeof config === 'function'
    ? (config as Trait)
    : Array.isArray(config)
      ? (config[0] as Trait)
      : undefined;
}

/** Match the whole list before reading any values. A tuple can supply its value with a getter. */
export function matchesSpawnList(
  list: SpawnList | undefined,
  configs: ConfigurableTrait[]
): list is SpawnList {
  if (list === undefined) return false;
  const traits = list.traits;
  if (traits.length !== configs.length) return false;
  for (let i = 0; i < traits.length; i++) {
    const config = configs[i];
    if (traits[i] === config) continue;
    if (!Array.isArray(config) || config[0] !== traits[i]) return false;
  }
  return true;
}

/**
 * The world remembers where each ordered list of plain traits led, whatever values it gives.
 * A hash of the trait ids picks a slot when the last spawn did not match.
 */
export function lookUpSpawnList(
  ctx: WorldContext,
  configs: ConfigurableTrait[]
): SpawnList | undefined {
  const graph = ctx.archetypes;
  let hash = configs.length;
  for (let i = 0; i < configs.length; i++) {
    const trait = namedTrait(configs[i]);
    if (trait === undefined) return undefined;
    hash = (Math.imul(hash, 31) + trait.id) | 0;
  }
  const slot = hash & (graph.spawnLists.length - 1);
  let list = graph.spawnLists[slot];
  if (!matchesSpawnList(list, configs)) {
    list = createSpawnList(ctx, configs);
    if (list === undefined) return undefined;
    graph.spawnLists[slot] = list;
  }
  return (graph.lastSpawnList = list);
}

/** Only distinct plain traits can be placed without the rules for pairs and machines. */
function createSpawnList(ctx: WorldContext, configs: ConfigurableTrait[]): SpawnList | undefined {
  const traits: Trait[] = [];
  for (let i = 0; i < configs.length; i++) {
    const trait = namedTrait(configs[i])!;
    if (trait[$internal].kind !== 'trait') return undefined;
    for (let j = 0; j < i; j++) if (traits[j].id === trait.id) return undefined;
    traits.push(trait);
    ensureTraitInstance(ctx, trait);
  }

  // Registration hooks can change the inputs or replace instances. Resolve them afterwards.
  const graph = ctx.archetypes;
  const instances: TraitInstance[] = [];
  let archetype = graph.root;
  for (let i = 0; i < traits.length; i++) {
    if (namedTrait(configs[i]) !== traits[i]) return undefined;
    const instance = getTraitInstance(ctx.traitInstances, traits[i])!;
    instances.push(instance);
    if (instance.splits) archetype = stepArchetype(graph, archetype, instance);
  }

  // One writer belongs to the archetype. Sparse traits and other orders share its columns.
  if (archetype.instances.length === instances.length) {
    if (archetype.spawnList === undefined) {
      return (archetype.spawnList = {
        traits,
        instances,
        archetype,
        write: createSpawnWriter(archetype, instances),
      });
    }
    if (matchesSpawnList(archetype.spawnList, configs)) return archetype.spawnList;
  }
  return { traits, instances, archetype, write: undefined };
}

/** Forgets every list, for when a trait changes where it is stored and lists lead elsewhere. */
export function clearSpawnLists(graph: ArchetypeGraph) {
  graph.spawnLists.fill(undefined);
  graph.lastSpawnList = undefined;
  graph.spawners.fill(undefined);
}
