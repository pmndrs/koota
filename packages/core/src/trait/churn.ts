/**
 * The signs that a trait churns, which is what moves it out of the tables. Either its entities
 * keep losing it, or it is a tag that splits them into many small tables. Everything here only
 * reads, so devtools can show what a storage choice goes by.
 */
import type { Archetype } from '../archetype/types';
import type { WorldContext } from '../world/types';
import { isMovable } from './trait';
import type { TraitInstance } from './types';

/** How strong a sign is, and how strong it has to be for the trait to leave the tables. */
export type ChurnSign = { count: number; limit: number };

export function countHolders(nodes: Archetype[], { generationId, bitflag }: TraitInstance) {
  let held = 0;
  for (let i = 0; i < nodes.length; i++) {
    if ((nodes[i].words[generationId] & bitflag) !== 0) held += nodes[i].entities.length;
  }
  return held;
}

/**
 * How many times the removals of a trait and the holders noted with them are due to halve. They
 * halve for each window of 64 rounds since they were last brought up to date.
 */
export function getRemovalFade(ctx: WorldContext, instance: TraitInstance) {
  // A shift reads its count modulo 32.
  return Math.min((ctx.round >> 6) - instance.removesWindow, 31);
}

/** How many removals move a trait that at most so many entities held while they were counted. */
export function getRemovalLimit(held: number) {
  return Math.max(2 * held, 64);
}

/** The removals of a trait as a storage choice would see them now. */
export function readRemovals(ctx: WorldContext, instance: TraitInstance): ChurnSign {
  const fade = getRemovalFade(ctx, instance);
  const held = Math.max(countHolders(ctx.archetypes.nodes, instance), instance.held >> fade);
  return { count: instance.removes >> fade, limit: getRemovalLimit(held) };
}

/** Whether a trait is a tag in tables that the trait domain may move. */
function isMovableTag(instance: TraitInstance): boolean {
  const context = instance.context;
  return instance.splits && context.type === 'tag' && isMovable(context);
}

/** The tables that a tag splits entities into count when they average under 16 rows. */
export function countSmallTables(tables: number, rows: number): ChurnSign {
  return { count: rows < tables * 16 ? tables : 0, limit: 8 };
}

/**
 * Finds the movable tags that split the world's populated archetypes and counts the small tables
 * of each. The archetypes that share a non-tag core form a group, and a tag splits a group when
 * only some of its archetypes hold the tag. Its tables are those of all the groups it splits.
 */
export function readTagSplits(nodes: Archetype[]): Map<TraitInstance, ChurnSign> {
  const groups = new Map<string, { nodes: Archetype[]; rows: number; largest: Archetype }>();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const len = node.entities.length;
    if (len === 0) continue;
    const instances = node.instances;
    const coreIds: number[] = [];
    for (let j = 0; j < instances.length; j++) {
      if (!isMovableTag(instances[j])) coreIds.push(instances[j].edge);
    }
    if (coreIds.length > 1) coreIds.sort((a, b) => a - b);
    const key = coreIds.join(',');
    let group = groups.get(key);
    if (group === undefined) {
      group = { nodes: [], rows: 0, largest: node };
      groups.set(key, group);
    }
    if (len > group.largest.entities.length) group.largest = node;
    group.nodes.push(node);
    group.rows += len;
  }

  // A tag splits a group when only some of its archetypes hold the tag. The tables of every
  // group a tag splits are weighed together.
  const split = new Map<TraitInstance, { tables: number; rows: number }>();
  for (const group of groups.values()) {
    const size = group.nodes.length;
    if (size === 1) continue;
    let tables = size;
    let rows = group.rows;
    let source: Archetype | undefined;
    // During setup one table can still hold most of the entities waiting for tags. If the
    // other tables are sparse, consider only them and the tags whose move leaves that table
    // untouched.
    const largest = group.largest.entities.length;
    if (rows >= size * 16 && rows - largest < (size - 1) * 16) {
      source = group.largest;
      tables--;
      rows -= largest;
    }
    const counts = new Map<TraitInstance, number>();
    for (let i = 0; i < size; i++) {
      const instances = group.nodes[i].instances;
      for (let j = 0; j < instances.length; j++) {
        const instance = instances[j];
        if (isMovableTag(instance) && (source === undefined || !instance.inArchetype[source.id])) {
          counts.set(instance, (counts.get(instance) ?? 0) + 1);
        }
      }
    }
    for (const [tag, count] of counts) {
      if (count === size) continue;
      let weight = split.get(tag);
      if (weight === undefined) split.set(tag, (weight = { tables: 0, rows: 0 }));
      weight.tables += tables;
      weight.rows += rows;
    }
  }
  const signs = new Map<TraitInstance, ChurnSign>();
  for (const [tag, { tables, rows }] of split) {
    signs.set(tag, countSmallTables(tables, rows));
  }
  return signs;
}
