import type { Entity, Relation, Trait, World } from '@koota/core';
import { $internal } from '@koota/core';
import { rank, sortArchetypeTraits } from '../archetypes/archetype-groups';
import { type Archetype, getEntityArchetype } from '../archetypes/archetypes';
import { readLinkedEntities } from '../entities/entity-data';
import { getWorldEntity } from '../worlds/world-info';
import { readEntityTraits, readTraitEntities } from '../entities/membership';
import { getTraitName, getTraitRelation, isMachineState } from '../traits/trait-info';

export interface RelationRecord {
  trait: Trait;
  relation: Relation<Trait>;
  name: string;
  exclusive: boolean;
}

/** Resolve the relation behind each relation trait. */
export function resolveRelations(relationTraits: Trait[]): RelationRecord[] {
  const records: RelationRecord[] = [];
  for (const trait of relationTraits) {
    const relation = getTraitRelation(trait);
    if (!relation) continue;
    const name = getTraitName(trait);
    records.push({ trait, relation, name, exclusive: relation[$internal].exclusive });
  }
  // A fixed order keeps layouts stable across rebuilds.
  records.sort((a, b) => a.trait.id - b.trait.id);
  return records;
}

/* Shapes: what kind of thing an entity is ----------------------------------------------------- */

/**
 * Relations are the edges of the graph, and a state comes and goes while the entity stays what it
 * is. A state that was given a table splits archetypes like any other trait there.
 */
function isShapeTrait(trait: Trait): boolean {
  if (trait.storage === 'table') return true;
  return getTraitRelation(trait) === null && !isMachineState(trait);
}

/** Entities of one shape have the same traits, so they are all in one archetype. */
function getShape(world: World, entity: Entity): string {
  if (entity === getWorldEntity(world)) return 'world';
  const traits = readEntityTraits(world, entity).filter(isShapeTrait);
  return traits.map((trait) => trait.id).join();
}

/**
 * The traits of an entity's shape, in the order its archetype goes by and then the sparse ones. Tags
 * come before all others, since a label can be too short for more than what the entity is.
 */
function readShapeTraits(world: World, entity: Entity, withSparse: boolean): Trait[] {
  const stored = sortArchetypeTraits(world, getEntityArchetype(world, entity));
  const others = withSparse ? readEntityTraits(world, entity) : [];
  const sparse = others.filter((trait) => !stored.includes(trait));
  return [...stored, ...sparse].filter(isShapeTrait).sort((a, b) => rank(a) - rank(b));
}

/* Entity graph: entities that relate, merged when they are structurally identical ---------- */

export interface EntityGroup {
  id: string;
  /** The one all of its members are in. */
  archetype: Archetype;
  /** What all of its members have, apart from relations and machine states. */
  traits: Trait[];
  /** Members, sorted. */
  entities: Entity[];
  /** The member, when the group is a single entity. */
  entity: Entity | null;
  /** Singled out by the user; never merged with look-alikes. */
  pinned: boolean;
}

export interface EntityGraphEdge {
  id: string;
  source: string;
  target: string;
  relation: RelationRecord;
  /** Number of (source entity, target entity) pairs this edge summarizes. */
  count: number;
}

export interface EntityGraph {
  nodes: EntityGroup[];
  edges: EntityGraphEdge[];
  /** How many steps its entities were told apart by. */
  detail: number;
}

/** FNV-1a, so group ids stay short and stable across rebuilds. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Every entity that takes part in a relation is in a node, together with those that cannot be told
 * apart from it. So a hundred bullets fired by the player are one node while an enemy chasing
 * something else stands alone.
 *
 * Entities are told apart in steps: by archetype, by all of their traits, by what they relate to,
 * and by what that relates to in turn. A step that would make the graph too large to read is left
 * out. It takes a smaller graph to add one again, so that it does not go back and forth.
 */
export function buildEntityGraph(
  world: World,
  relations: RelationRecord[],
  pinned: ReadonlySet<Entity>,
  lastDetail = 3
): EntityGraph {
  const pairs: { source: Entity; relation: RelationRecord; target: Entity }[] = [];
  const entities = new Set<Entity>();

  for (const rel of relations) {
    for (const source of readTraitEntities(world, rel.trait)) {
      for (const target of readLinkedEntities(world, source, rel.trait)) {
        if (!world.has(target)) continue;
        pairs.push({ source, relation: rel, target });
        entities.add(source);
        entities.add(target);
      }
    }
  }

  const colorBy = (getColor: (entity: Entity) => string) =>
    new Map(
      [...entities].map((entity) => [entity, pinned.has(entity) ? `pin:${entity}` : getColor(entity)])
    );

  /** Folds the colors of what each entity relates to into its own. */
  const foldNeighbors = (color: Map<Entity, string>) => {
    const neighbors = new Map<Entity, Set<string>>();
    const add = (entity: Entity, neighbor: string) => {
      if (!neighbors.has(entity)) neighbors.set(entity, new Set());
      neighbors.get(entity)!.add(neighbor);
    };
    for (const { source, relation, target } of pairs) {
      add(source, `${relation.trait.id}>${color.get(target)}`);
      add(target, `${relation.trait.id}<${color.get(source)}`);
    }
    return colorBy(
      (entity) => `g${hash([color.get(entity), ...[...neighbors.get(entity)!].sort()].join('|'))}`
    );
  };

  /** What a group is, before its members are told apart by what they relate to. */
  let kind = colorBy((entity) => `table:${getEntityArchetype(world, entity).id}`);
  let color = kind;
  let detail = 0;
  for (const step of [
    () => colorBy((entity) => getShape(world, entity)),
    foldNeighbors,
    foldNeighbors,
  ]) {
    const next = step(color);
    if (new Set(next.values()).size > (detail < lastDetail ? 60 : 45)) break;
    if (detail === 0) kind = next;
    color = next;
    detail++;
  }

  const groups = new Map<string, Entity[]>();
  for (const entity of entities) {
    const key = color.get(entity)!;
    let members = groups.get(key);
    if (!members) groups.set(key, (members = []));
    members.push(entity);
  }

  // Node ids must survive changes elsewhere in the graph, or lingering shows stale ghosts
  // and nodes jump. A lone entity is its own identity: its traits may change under it (a
  // blinking tag, a temporary state) without it becoming a different node. A group is defined
  // by what its members share, so it goes by its kind. Only when one kind splits into several
  // groups do the ids of what they relate to tell them apart, which hold when a trait of a lone
  // entity among those changes.
  const kindIdOf = new Map<string, string>();
  for (const [key, [first, ...others]] of groups) {
    kindIdOf.set(key, others.length === 0 ? `ent:${first}` : `grp:${kind.get(first)}`);
  }
  const foldIds = (ids: Map<string, string>) => {
    const neighbors = new Map<string, Set<string>>();
    for (const key of groups.keys()) neighbors.set(key, new Set());
    for (const { source, relation, target } of pairs) {
      const [from, to] = [color.get(source)!, color.get(target)!];
      neighbors.get(from)!.add(`${relation.trait.id}>${ids.get(to)}`);
      neighbors.get(to)!.add(`${relation.trait.id}<${ids.get(from)}`);
    }
    return new Map(
      [...kindIdOf].map(([key, id]) => [
        key,
        groups.get(key)!.length === 1
          ? id
          : `${id}:${hash([...neighbors.get(key)!].sort().join('|'))}`,
      ])
    );
  };
  const splitIdOf = foldIds(foldIds(kindIdOf));
  const countIds = (ids: Map<string, string>) => {
    const counts = new Map<string, number>();
    for (const id of ids.values()) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  };
  const [groupsPerKind, groupsPerSplit] = [countIds(kindIdOf), countIds(splitIdOf)];

  const nodeIdOf = new Map<Entity, string>();
  const nodes: EntityGroup[] = [];
  for (const [key, members] of groups) {
    members.sort((a, b) => a - b);
    const isLone = members.length === 1;
    let id = kindIdOf.get(key)!;
    if (groupsPerKind.get(id)! > 1) id = splitIdOf.get(key)!;
    if (groupsPerSplit.get(id)! > 1) id = `${id}:${key}`;
    for (const entity of members) nodeIdOf.set(entity, id);
    nodes.push({
      id,
      archetype: getEntityArchetype(world, members[0]),
      traits: readShapeTraits(world, members[0], isLone || detail > 0),
      entities: members,
      entity: isLone ? members[0] : null,
      pinned: pinned.has(members[0]),
    });
  }

  const edges = new Map<string, EntityGraphEdge>();
  for (const { source, relation, target } of pairs) {
    const sourceId = nodeIdOf.get(source)!;
    const targetId = nodeIdOf.get(target)!;
    const id = `${sourceId}|${relation.trait.id}|${targetId}`;
    const edge = edges.get(id);
    if (edge) edge.count++;
    else edges.set(id, { id, source: sourceId, target: targetId, relation, count: 1 });
  }

  return {
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...edges.values()].sort((a, b) => a.id.localeCompare(b.id)),
    detail,
  };
}

/* Tree: hierarchical view of a single relation ----------------------------------------------- */

export interface TreeRow {
  entity: Entity;
  depth: number;
  /** Direct children (entities pointing at this one). */
  childCount: number;
  isOpen: boolean;
  /** True when what is under this entity is already listed further up. */
  repeated: boolean;
}

export interface TreeData {
  roots: Entity[];
  children: Map<Entity, Entity[]>;
  /** Sources whose targets are all gone. */
  dangling: Entity[];
}

export function buildTree(world: World, relation: RelationRecord): TreeData {
  const children = new Map<Entity, Entity[]>();
  /** The first target of each source. */
  const above = new Map<Entity, Entity>();
  const dangling: Entity[] = [];

  for (const entity of readTraitEntities(world, relation.trait)) {
    const targets = readLinkedEntities(world, entity, relation.trait).filter((t) => world.has(t));
    if (targets.length === 0) {
      dangling.push(entity);
      continue;
    }
    above.set(entity, targets[0]);
    for (const target of targets) {
      let list = children.get(target);
      if (!list) {
        list = [];
        children.set(target, list);
      }
      list.push(entity);
    }
  }

  for (const list of children.values()) list.sort((a, b) => a - b);

  const reached = new Set<Entity>();
  const reach = (root: Entity) => {
    const left = [root];
    while (left.length > 0) {
      const entity = left.pop()!;
      if (reached.has(entity)) continue;
      reached.add(entity);
      for (const child of children.get(entity) ?? []) left.push(child);
    }
  };

  // Roots are targets that do not themselves point anywhere.
  const targets = [...children.keys()].sort((a, b) => a - b);
  const roots = targets.filter((target) => !above.has(target));
  roots.forEach(reach);

  // All that is left goes around in circles or hangs below one, so each circle gets a root too.
  for (const target of targets) {
    if (reached.has(target)) continue;
    let root = target;
    for (const path = new Set<Entity>(); !path.has(root); root = above.get(root)!) path.add(root);
    roots.push(root);
    reach(root);
  }

  return { roots, children, dangling: dangling.sort((a, b) => a - b) };
}

/**
 * Flattens a tree for rendering. An entity with several targets is listed below each, but opens in
 * the first place only. In every place, a graph whose branches meet again would have more rows than
 * there is memory for. The first ten levels start open and all below them closed, apart from what
 * is toggled.
 */
export function flattenTree(tree: TreeData, toggled: ReadonlySet<Entity>): TreeRow[] {
  const rows: TreeRow[] = [];
  const listed = new Set<Entity>();
  const left = tree.roots.map((entity) => ({ entity, depth: 0 })).reverse();
  while (left.length > 0) {
    const { entity, depth } = left.pop()!;
    const kids = tree.children.get(entity) ?? [];
    const repeated = kids.length > 0 && listed.has(entity);
    const isOpen = !repeated && toggled.has(entity) !== depth < 10;
    rows.push({ entity, depth, childCount: kids.length, isOpen, repeated });
    if (repeated) continue;
    listed.add(entity);
    if (!isOpen) continue;
    for (let i = kids.length - 1; i >= 0; i--) left.push({ entity: kids[i], depth: depth + 1 });
  }
  return rows;
}
