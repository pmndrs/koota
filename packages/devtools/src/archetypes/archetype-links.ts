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

/** A trait of a table, by how the table compares with those that lead to it. */
export interface ComparedTrait {
  trait: Trait;
  kind: 'own' | 'added' | 'removed' | 'shared';
}

/** What sets a table apart comes first. Without a table that leads to it, that is all of its traits. */
export function compareTraits({ traits, links }: LinkedArchetype): ComparedTrait[] {
  if (links.length === 0) return traits.map((trait) => ({ trait, kind: 'own' }));
  const added = new Set(links.flatMap((link) => link.added));
  const removed = new Set(links.flatMap((link) => link.removed));
  const shared = traits.filter((trait) => !added.has(trait) && !removed.has(trait));
  return [
    ...[...removed].map((trait): ComparedTrait => ({ trait, kind: 'removed' })),
    ...[...added].map((trait): ComparedTrait => ({ trait, kind: 'added' })),
    ...shared.map((trait): ComparedTrait => ({ trait, kind: 'shared' })),
  ];
}

/** Whether what two archetypes differ in says more than a list of all their traits. */
function isNear(a: Archetype, b: Archetype): boolean {
  return isExcluded(a) === isExcluded(b) && compareArchetypes(a, b) >= 0;
}

/**
 * The first of the shown archetypes on every way that koota has gone from each one, a trait at a
 * time and either only with fewer or only with more. What it went past is not among them.
 */
function findNearest(world: World, shown: Set<Archetype>, step: 'fewer' | 'more') {
  const nearest = new Map<Archetype, Archetype[]>();
  const compare = (a: Archetype, b: Archetype) =>
    (a.instances.length - b.instances.length) * (step === 'fewer' ? 1 : -1);
  // Whatever one leads to comes before it.
  for (const archetype of [...world[$internal].archetypes.nodes].sort(compare)) {
    const found = new Set<Archetype>();
    for (const next of archetype.edges) {
      if (next === undefined || compare(next, archetype) >= 0) continue;
      for (const other of shown.has(next) ? [next] : (nearest.get(next) ?? [])) found.add(other);
    }
    nearest.set(archetype, [...found].sort(compareTables));
  }
  return nearest;
}

/** The tables that an archetype adds traits to, without those that lead to another of them. */
function findParents(archetype: Archetype, shown: Set<Archetype>, fewer: Archetype[]): Archetype[] {
  const near = fewer.filter((other) => isNear(archetype, other));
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

  const fewer = findNearest(world, shown, 'fewer');
  const more = findNearest(world, shown, 'more');
  for (const archetype of shown) {
    for (const parent of findParents(archetype, shown, fewer.get(archetype)!))
      link(parent, archetype);
  }

  for (const table of world[$internal].archetypes.nodes) {
    if (table.capacity === 0 || shown.has(table)) continue;
    const around = [...fewer.get(table)!, ...more.get(table)!]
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
