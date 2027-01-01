import type { TraitInstance } from '../trait/types';
import { stepArchetype } from './graph';
import { createRowWriter } from './row-writer';
import type { ArchetypeGraph, TraitPlacement } from './types';

/**
 * Finds where a new entity with these distinct plain traits is placed. The answer holds until the
 * layout of the graph changes, so a caller can keep it for the next entity with the same traits.
 *
 * One compiled writer belongs to each archetype, for the first order its traits were named in.
 * Sparse traits and other orders use the writers of the traits.
 */
export function resolveTraitPlacement(
  graph: ArchetypeGraph,
  instances: TraitInstance[]
): TraitPlacement {
  let archetype = graph.root;
  for (const instance of instances) {
    if (instance.splits) archetype = stepArchetype(graph, archetype, instance);
  }
  if (archetype.instances.length !== instances.length) {
    return { instances, archetype, write: undefined, watcherSlots: null, watchersAt: -1 };
  }
  const own = (archetype.writer ??= { instances, write: createRowWriter(archetype, instances) });
  const ordered = own.instances.every((instance, i) => instance === instances[i]);
  const write = ordered ? own.write : undefined;
  return { instances, archetype, write, watcherSlots: null, watchersAt: -1 };
}
