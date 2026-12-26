import { $internal, type Trait, type World } from '@koota/core';
import { compareArchetypes, extendsArchetype, getTraits, isExcluded, rank } from './archetype-groups';
import type { Archetype } from './archetypes';

/** Two tables with the same traits, except for those that are named here. */
export interface ArchetypeLink {
  from: Archetype;
  added: Trait[];
  removed: Trait[];
}

export interface LinkedArchetype {
  archetype: Archetype;
  /** Its traits. Those that few of the tables it is not linked to have come first. */
  traits: Trait[];
  /** How it differs from the tables that lead to it. */
  links: ArchetypeLink[];
}

/** Whether what two archetypes differ in says more than a list of all their traits. */
function isNear(a: Archetype, b: Archetype): boolean {
  return isExcluded(a) === isExcluded(b) && compareArchetypes(a, b) >= 0;
}

/**
 * The first of the archetypes on every way that koota has gone from here one trait at a time,
 * either only with fewer or only with more. What it went past is not among them.
 */
function findNext(start: Archetype, among: Set<Archetype>, step: 'fewer' | 'more'): Archetype[] {
  const found = new Set<Archetype>();
  const passed = new Set([start]);
  for (const archetype of passed) {
    for (const next of archetype.edges) {
      if (next === undefined) continue;
      const hasFewer = next.instances.length < archetype.instances.length;
      if (hasFewer === (step === 'fewer')) (among.has(next) ? found : passed).add(next);
    }
  }
  return [...found];
}

/** The tables that an archetype adds traits to, without those that lead to another of them. */
function findParents(archetype: Archetype, shown: Set<Archetype>): Archetype[] {
  const near = findNext(archetype, shown, 'fewer').filter((other) => isNear(archetype, other));
  const parents = near.filter((a) => !near.some((b) => extendsArchetype(b, a)));
  if (parents.length > 0) return parents;

  // Koota can also change several traits at once, which leaves no steps between the two.
  let closest: Archetype | undefined;
  for (const other of shown) {
    if (closest && other.instances.length <= closest.instances.length) continue;
    if (extendsArchetype(archetype, other) && isNear(archetype, other)) closest = other;
  }
  return closest ? [closest] : [];
}

/** What queries skip comes last, and before that the one with the most room is first. */
function compareTables(a: Archetype, b: Archetype): number {
  return Number(isExcluded(a)) - Number(isExcluded(b)) || b.capacity - a.capacity || a.id - b.id;
}

/**
 * Links tables that differ in few traits. One leads to another that has all of its traits and
 * more. When one trait took the place of another, the entities went through a table that is now
 * empty, so the tables around it are linked to the largest of them.
 */
export function linkArchetypes(world: World, archetypes: Archetype[]): LinkedArchetype[] {
  const shown = new Set([...archetypes].sort(compareTables));
  const links = new Map<Archetype, ArchetypeLink[]>();
  const partOf = new Map<Archetype, Set<Archetype>>();
  for (const archetype of shown) {
    links.set(archetype, []);
    partOf.set(archetype, new Set([archetype]));
  }

  const link = (from: Archetype, to: Archetype) => {
    const [before, after] = [getTraits(from), getTraits(to)];
    const added = after.filter((trait) => !before.includes(trait));
    const removed = before.filter((trait) => !after.includes(trait));
    links.get(to)!.push({ from, added, removed });

    const part = partOf.get(from)!;
    for (const archetype of partOf.get(to)!) partOf.set(archetype, part.add(archetype));
  };

  for (const archetype of shown) {
    for (const parent of findParents(archetype, shown)) link(parent, archetype);
  }

  for (const table of world[$internal].archetypes.nodes) {
    if (table.capacity === 0 || shown.has(table)) continue;
    const around = [...findNext(table, shown, 'fewer'), ...findNext(table, shown, 'more')]
      .filter((archetype) => isNear(archetype, table))
      .sort(compareTables);
    const [largest, ...others] = around;
    for (const other of others) {
      const isApart = partOf.get(largest) !== partOf.get(other);
      if (isApart && links.get(other)!.length === 0 && isNear(largest, other)) link(largest, other);
    }
  }

  const uses = new Map<Trait, number>();
  for (const part of new Set(partOf.values())) {
    const traits = new Set([...part].flatMap(getTraits));
    for (const trait of traits) uses.set(trait, (uses.get(trait) ?? 0) + 1);
  }
  return [...shown].map((archetype) => ({
    archetype,
    traits: getTraits(archetype).sort((a, b) => uses.get(a)! - uses.get(b)! || rank(a) - rank(b)),
    links: links.get(archetype)!,
  }));
}
