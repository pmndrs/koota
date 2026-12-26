import { $internal, IsExcluded, type Trait, type World } from '@koota/core';
import { type Archetype, getArchetypeTraits, readArchetypes } from './archetypes';
import { getTraitName, getTraitType, isMachineState } from '../traits/trait-info';

type TraitInstance = Archetype['instances'][number];

/**
 * Archetypes that hold one kind of entity. Two are of a kind when they share more traits than they
 * differ in. A trait that only some entities of a kind have splits them over several archetypes,
 * and each has a table of its own.
 */
export interface ArchetypeGroup {
  /** The lowest id among the archetypes, which stays when others join. */
  id: number;
  name: string;
  /** The tag that names the group. Without one the name lists traits. */
  tag: Trait | null;
  /** The traits every archetype of the group holds. Those that few other kinds have come first. */
  shared: Trait[];
  /** The one with the most room first. Room is kept when entities leave, so the order holds. */
  archetypes: Archetype[];
}

export interface ArchetypeNode {
  archetype: Archetype;
  /** The traits it adds to the archetype above it. The first of a path lists all it holds. */
  names: string[];
  children: ArchetypeNode[];
}

function countBits(word: number): number {
  let count = 0;
  for (let rest = word; rest !== 0; rest &= rest - 1) count++;
  return count;
}

/** How many more traits two archetypes share than they differ in, which is below zero if fewer. */
export function compareArchetypes(a: Archetype, b: Archetype): number {
  let balance = 0;
  for (let i = 0; i < Math.max(a.words.length, b.words.length); i++) {
    const [x, y] = [a.words[i] ?? 0, b.words[i] ?? 0];
    balance += countBits(x & y) - countBits(x ^ y);
  }
  return balance;
}

/** Whether the archetype holds every trait of the other and more. */
export function extendsArchetype(archetype: Archetype, other: Archetype): boolean {
  return (
    archetype.instances.length > other.instances.length &&
    other.words.every((word, i) => (word & ~(archetype.words[i] ?? 0)) === 0)
  );
}

/** Whether queries skip its entities, as they do the one that holds the traits of the world. */
export function isExcluded({ instances }: Archetype): boolean {
  return instances.some(({ trait }) => trait === IsExcluded);
}

function holds({ words }: Archetype, { generationId, bitflag }: TraitInstance): boolean {
  return ((words[generationId] ?? 0) & bitflag) !== 0;
}

/** Whether entities were also seen without the trait but otherwise the same. */
function hasTableWithout({ instances, edges }: Archetype, trait: Trait): boolean {
  const instance = instances.find((instance) => instance.trait === trait);
  return instance !== undefined && (edges[instance.edge]?.capacity ?? 0) > 0;
}

/** Tags read like type names ("Player", "Bullet"). A state comes and goes, so it says the least. */
export function rank(trait: Trait): number {
  if (isMachineState(trait)) return 2;
  return getTraitType(trait) === 'tag' ? 0 : 1;
}

/** In the order of definition, which tends to put what matters most first. */
export const getTraits = ({ instances }: Archetype) => instances.map(({ trait }) => trait);

const joinNames = (traits: Trait[]) => traits.map(getTraitName).join(', ');

/**
 * Follows archetypes that are alike from one to the next. Those that queries skip are apart from
 * the others, however few traits they share.
 */
function splitByKind(archetypes: Archetype[]): Archetype[][] {
  const excluded = archetypes.filter(isExcluded);
  const kinds = excluded.length > 0 ? [excluded] : [];
  const rest = new Set(archetypes.filter((archetype) => !isExcluded(archetype)));
  for (const first of rest) {
    rest.delete(first);
    const kind = [first];
    kinds.push(kind);
    for (const archetype of kind) {
      for (const other of rest) {
        if (compareArchetypes(archetype, other) <= 0) continue;
        rest.delete(other);
        kind.push(other);
      }
    }
  }
  return kinds;
}

/** The traits that all of the archetypes hold. */
function getSharedTraits([first, ...others]: Archetype[]): Trait[] {
  return first.instances
    .filter((instance) => others.every((archetype) => holds(archetype, instance)))
    .map(({ trait }) => trait);
}

/**
 * How many kinds have each trait. A trait that few have says more about one of them. What entities
 * pass through while they are given their traits is no kind of its own.
 */
function countUses(kinds: Archetype[][]): Map<Trait, number> {
  const uses = new Map<Trait, number>();
  const isPassing = (archetype: Archetype, kind: Archetype[]) =>
    kinds.some((other) => other !== kind && other.some((a) => extendsArchetype(a, archetype)));
  for (const kind of kinds) {
    if (kind.every((archetype) => isPassing(archetype, kind))) continue;
    for (const trait of new Set(kind.flatMap(getTraits))) uses.set(trait, (uses.get(trait) ?? 0) + 1);
  }
  return uses;
}

function toGroup(kind: Archetype[], uses: Map<Trait, number>): ArchetypeGroup {
  const archetypes = [...kind].sort((a, b) => b.capacity - a.capacity || a.id - b.id);
  const countOf = (trait: Trait) => uses.get(trait) ?? 0;
  const shared = getSharedTraits(archetypes).sort(
    (a, b) => countOf(a) - countOf(b) || rank(a) - rank(b)
  );
  const candidates = shared.length > 0 ? shared : getTraits(archetypes[0]);
  const fewest = Math.min(...candidates.map(countOf));
  const telling = candidates.filter((trait) => countOf(trait) === fewest);

  const comesAndGoes = (tag: Trait) =>
    archetypes.some((archetype) => hasTableWithout(archetype, tag));
  const tags = shared.filter((trait) => telling.includes(trait) && rank(trait) === 0);
  const lasting = tags.find((tag) => !comesAndGoes(tag)) ?? tags[0] ?? null;
  const tag = isExcluded(archetypes[0]) ? IsExcluded : lasting;

  return {
    id: Math.min(...archetypes.map(({ id }) => id)),
    name: joinNames(tag ? [tag] : telling) || 'No table traits',
    tag,
    shared,
    archetypes,
  };
}

/** The kind with the largest table first, and what queries skip last. */
function compareGroups(a: ArchetypeGroup, b: ArchetypeGroup): number {
  const [roomA, roomB] = [a.archetypes[0].capacity, b.archetypes[0].capacity];
  const isLast = ({ tag }: ArchetypeGroup) => Number(tag === IsExcluded);
  return isLast(a) - isLast(b) || roomB - roomA || a.id - b.id;
}

interface ArchetypeGroups {
  /** The kinds the world has had entities of, with the tables that entities have left. */
  stored: ArchetypeGroup[];
  /** Archetypes that never held an entity, so they have no table. */
  unused: ArchetypeGroup[];
}

/** A reset replaces the graph, so groups are kept with the graph they were read from. */
const cache = new WeakMap<object, ArchetypeGroups & { key: string }>();

/** Every archetype in its group. The groups are the same objects until one of them changes. */
export function readArchetypeGroups(world: World): ArchetypeGroups {
  const graph = world[$internal].archetypes;
  const key = graph.nodes.map(({ id, capacity }) => `${id}:${capacity}`).join();

  let groups = cache.get(graph);
  if (groups === undefined || groups.key !== key) {
    const archetypes = readArchetypes(world);
    const stored = splitByKind(archetypes.filter(({ capacity }) => capacity > 0));
    const unused = splitByKind(archetypes.filter(({ capacity }) => capacity === 0));
    const uses = countUses(stored);
    const group = (kinds: Archetype[][]) =>
      kinds.map((kind) => toGroup(kind, uses)).sort(compareGroups);
    groups = { key, stored: group(stored), unused: group(unused) };
    cache.set(graph, groups);
  }
  return groups;
}

/** The groups the archetypes are in, each with only the ones that were asked for. */
export function pickArchetypeGroups(
  groups: ArchetypeGroup[],
  archetypes: Archetype[]
): ArchetypeGroup[] {
  const picked = new Set(archetypes);
  return groups
    .map((group) => ({ ...group, archetypes: group.archetypes.filter((a) => picked.has(a)) }))
    .filter((group) => group.archetypes.length > 0);
}

/**
 * Hangs each archetype of a group under the one that has the most of its traits and no others, so
 * a step down names the traits it adds. An archetype with nothing above it starts a path. What
 * sets a path apart from the others of its group comes first.
 */
export function nestArchetypes(group: ArchetypeGroup): ArchetypeNode[] {
  const { tag, shared, archetypes } = group;
  const nodes = new Map<Archetype, ArchetypeNode>();
  const parents = new Map<Archetype, Archetype>();

  // Whatever an archetype can hang under holds fewer traits, so it is placed first.
  const byTraits = [...archetypes].sort((a, b) => a.instances.length - b.instances.length);
  for (const archetype of byTraits) {
    let parent: Archetype | undefined;
    for (const other of nodes.keys()) {
      if (parent && other.instances.length <= parent.instances.length) continue;
      if (extendsArchetype(archetype, other)) parent = other;
    }
    if (parent) parents.set(archetype, parent);
    nodes.set(archetype, { archetype, names: [], children: [] });
  }

  const paths: ArchetypeNode[] = [];
  const all = getSharedTraits(archetypes);
  const common = [...shared, ...all.filter((trait) => !shared.includes(trait))];
  const hasOnePath = parents.size === archetypes.length - 1;
  for (const archetype of archetypes) {
    const node = nodes.get(archetype)!;
    const parent = parents.get(archetype);
    const above = parent ? getTraits(parent) : common;
    const added = getTraits(archetype).filter((trait) => !above.includes(trait));
    if (parent) {
      node.names = added.map(getTraitName);
      nodes.get(parent)!.children.push(node);
    } else {
      const rest = common.filter((trait) => trait !== tag);
      const traits = hasOnePath ? [...rest, ...added] : [...added, ...rest];
      node.names = [...(tag ? [tag] : []), ...traits].map(getTraitName);
      paths.push(node);
    }
  }
  return paths;
}

/**
 * An archetype has no name of its own. It goes by the name of its group and the traits that set it
 * apart from what is in use there. A name that lists traits is cut at the end, so what sets it
 * apart comes first.
 */
export function getArchetypeName(world: World, archetype: Archetype) {
  const title = joinNames(getArchetypeTraits(archetype));
  const { stored, unused } = readArchetypeGroups(world);
  const group = [...stored, ...unused].find(({ archetypes }) => archetypes.includes(archetype));
  // The page of an archetype can outlive it for a moment.
  if (group === undefined) return { label: title, title };

  const { name, tag, archetypes } = group;
  const shared = getSharedTraits([
    archetype,
    ...archetypes.filter(({ entities }) => entities.length > 0),
  ]);
  const added = joinNames(getTraits(archetype).filter((trait) => !shared.includes(trait)));
  if (added === '') return { label: name, title };
  return { label: tag ? `${name} + ${added}` : `${added}, ${name}`, title };
}
