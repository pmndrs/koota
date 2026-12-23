import type { Entity, Relation, Trait, World } from '@koota/core';
import { $internal, IsExcluded } from '@koota/core';
import { readLinkedEntities } from '../../model/entity-data';
import { getWorldEntity } from '../../model/entity-info';
import { readEntityTraits, readTraitEntities } from '../../model/membership';
import {
  compareTraitNames,
  getTraitName,
  getTraitRelation,
  getTraitType,
  isMachineState,
} from '../../model/trait-info';

/** Longest node label that still fits comfortably in the panel. */
const MAX_LABEL_LENGTH = 14;

export interface RelationRecord {
  trait: Trait;
  relation: Relation<Trait>;
  name: string;
  exclusive: boolean;
}

/** Resolve the relation behind each relation trait, optionally narrowed by name. */
export function resolveRelations(relationTraits: Trait[], selectedNames: Set<string>) {
  const records: RelationRecord[] = [];
  for (const trait of relationTraits) {
    const relation = getTraitRelation(trait);
    if (!relation) continue;
    const name = getTraitName(trait);
    if (selectedNames.size > 0 && !selectedNames.has(name)) continue;
    records.push({ trait, relation, name, exclusive: relation[$internal].exclusive });
  }
  // A fixed order keeps layouts stable across rebuilds.
  records.sort((a, b) => a.trait.id - b.trait.id);
  return records;
}

/* Shapes: what kind of thing an entity is ----------------------------------------------------- */

/**
 * The traits that say what an entity is. It is finer than an archetype, which leaves out sparse
 * traits, and coarser too, since relations and machine states do not count.
 */
export interface Shape {
  /** Stable identity: sorted ids of the traits. */
  key: string;
  traits: Trait[];
  /** Title for a node: the leading trait name, e.g. "Bullet". */
  label: string;
  /** Traits that did not fit in the title. */
  hiddenTraits: number;
  /** Every trait name, for tooltips and sheet titles. */
  fullLabel: string;
}

const shapeCache = new WeakMap<World, Map<string, Shape>>();

/** Relations are the edges of the graph, and a state comes and goes while the entity stays what it is. */
function isShapeTrait(trait: Trait): boolean {
  return trait !== IsExcluded && getTraitRelation(trait) === null && !isMachineState(trait);
}

/** Group entities by the traits they carry. */
export function getShape(world: World, entity: Entity): Shape {
  const isWorld = entity === getWorldEntity(world);
  const traits = readEntityTraits(world, entity).filter(isShapeTrait);
  const key = isWorld ? 'world' : traits.map((trait) => trait.id).join(',');

  let cache = shapeCache.get(world);
  if (!cache) {
    cache = new Map();
    shapeCache.set(world, cache);
  }
  const cached = cache.get(key);
  if (cached) return cached;

  const shape = buildShape(key, traits, isWorld);
  cache.set(key, shape);
  return shape;
}

/**
 * One name only: the panel is narrow and two shapes must sit side by side at full size.
 * The rest is spelled out on the node's second line and in full in the tooltip and sheet.
 */
function shortLabel(names: string[]): { label: string; shown: number } {
  const first = names[0];
  const label = first.length <= MAX_LABEL_LENGTH ? first : `${first.slice(0, MAX_LABEL_LENGTH - 1)}…`;
  return { label, shown: 1 };
}

function buildShape(key: string, traits: Trait[], isWorld: boolean): Shape {
  if (isWorld) return { key, traits, label: 'World', hiddenTraits: 0, fullLabel: 'World entity' };
  if (traits.length === 0) {
    return { key, traits, label: 'untyped', hiddenTraits: 0, fullLabel: 'No data traits' };
  }

  // Tags read like type names ("Player", "Bullet"), so they lead the label.
  const named = [...traits].sort((a, b) => {
    const aTag = getTraitType(a) === 'tag' ? 0 : 1;
    const bTag = getTraitType(b) === 'tag' ? 0 : 1;
    return aTag - bTag || compareTraitNames(a, b);
  });
  const names = named.map(getTraitName);
  const { label, shown } = shortLabel(names);
  return {
    key,
    traits: named,
    label,
    hiddenTraits: names.length - shown,
    fullLabel: names.join(', '),
  };
}

/* Entity graph: entities that relate, merged when they are structurally identical ---------- */

export interface EntityGroup {
  id: string;
  shape: Shape;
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
  entityCount: number;
  pairCount: number;
}

/**
 * How many rounds of neighborhood refinement decide equivalence. One round merges entities
 * with the same traits and the same relations to the same kinds of entity; a second round
 * also looks at what those neighbors relate to. More rounds split hairs nobody can see.
 */
const REFINEMENT_ROUNDS = 2;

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
 * Every entity that takes part in a relation is a node. Entities that cannot be told apart
 * by their traits and their relations collapse into one group node, so a hundred bullets
 * fired by the player are one node while an enemy chasing something else stands alone.
 */
export function buildEntityGraph(
  world: World,
  relations: RelationRecord[],
  pinned: Set<Entity>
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

  // Color refinement: start from the shape, then fold in the neighbors' colors.
  let color = new Map<Entity, string>();
  for (const entity of entities) {
    color.set(entity, pinned.has(entity) ? `pin:${entity}` : `shape:${getShape(world, entity).key}`);
  }

  for (let round = 0; round < REFINEMENT_ROUNDS; round++) {
    const outgoing = new Map<Entity, Set<string>>();
    const incoming = new Map<Entity, Set<string>>();
    for (const { source, relation, target } of pairs) {
      const relId = relation.trait.id;
      let out = outgoing.get(source);
      if (!out) outgoing.set(source, (out = new Set()));
      out.add(`${relId}>${color.get(target)}`);
      let inc = incoming.get(target);
      if (!inc) incoming.set(target, (inc = new Set()));
      inc.add(`${relId}<${color.get(source)}`);
    }

    const next = new Map<Entity, string>();
    for (const entity of entities) {
      const own = color.get(entity)!;
      if (own.startsWith('pin:')) {
        next.set(entity, own);
        continue;
      }
      const out = [...(outgoing.get(entity) ?? [])].sort().join(',');
      const inc = [...(incoming.get(entity) ?? [])].sort().join(',');
      next.set(entity, `g${hash(`${own}|${out}|${inc}`)}`);
    }
    color = next;
  }

  const groups = new Map<string, Entity[]>();
  for (const entity of entities) {
    const key = color.get(entity)!;
    let members = groups.get(key);
    if (!members) groups.set(key, (members = []));
    members.push(entity);
  }

  // Node ids must survive changes elsewhere in the graph, or lingering shows stale ghosts
  // and React remounts circles. A lone entity is its own identity: its traits may change
  // under it (a blinking tag, a temporary state) without it becoming a different node. A
  // group is defined by what its members share, so it is keyed by shape; only when one
  // shape splits into several groups does the refined signature tell them apart.
  const groupsPerShape = new Map<string, number>();
  for (const [key, members] of groups) {
    if (key.startsWith('pin:') || members.length === 1) continue;
    const { key: shapeKey } = getShape(world, members[0]);
    groupsPerShape.set(shapeKey, (groupsPerShape.get(shapeKey) ?? 0) + 1);
  }

  const nodeIdOf = new Map<Entity, string>();
  const nodes: EntityGroup[] = [];
  for (const [key, members] of groups) {
    members.sort((a, b) => a - b);
    const isPinned = key.startsWith('pin:');
    const shape = getShape(world, members[0]);
    const id =
      members.length === 1
        ? `ent:${members[0]}`
        : (groupsPerShape.get(shape.key) ?? 1) > 1
          ? `grp:${shape.key}:${key}`
          : `grp:${shape.key}`;
    for (const entity of members) nodeIdOf.set(entity, id);
    nodes.push({
      id,
      shape,
      entities: members,
      entity: members.length === 1 ? members[0] : null,
      pinned: isPinned,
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
    entityCount: entities.size,
    pairCount: pairs.length,
  };
}

/* Tree: hierarchical view of a single relation ----------------------------------------------- */

export interface TreeRow {
  entity: Entity;
  depth: number;
  /** Direct children (entities pointing at this one). */
  childCount: number;
  /** True when this entity already appeared on the path above (a cycle). */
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
  const sources = new Set<Entity>();
  const dangling: Entity[] = [];

  for (const entity of readTraitEntities(world, relation.trait)) {
    const targets = readLinkedEntities(world, entity, relation.trait).filter((t) => world.has(t));
    if (targets.length === 0) {
      dangling.push(entity);
      continue;
    }
    sources.add(entity);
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

  // Roots are targets that do not themselves point anywhere.
  const roots = [...children.keys()].filter((t) => !sources.has(t)).sort((a, b) => a - b);

  // A pure cycle has no root; surface one member so nothing stays hidden.
  if (roots.length === 0 && children.size > 0) {
    roots.push([...children.keys()].sort((a, b) => a - b)[0]);
  }

  return { roots, children, dangling: dangling.sort((a, b) => a - b) };
}

/** Flatten a tree for rendering, honoring collapsed nodes and guarding against cycles. */
export function flattenTree(tree: TreeData, collapsed: Set<Entity>): TreeRow[] {
  const rows: TreeRow[] = [];
  const visit = (entity: Entity, depth: number, path: Set<Entity>) => {
    const kids = tree.children.get(entity) ?? [];
    const repeated = path.has(entity);
    rows.push({ entity, depth, childCount: kids.length, repeated });
    if (repeated || collapsed.has(entity)) return;
    path.add(entity);
    for (const child of kids) visit(child, depth + 1, path);
    path.delete(entity);
  };
  for (const root of tree.roots) visit(root, 0, new Set());
  return rows;
}
