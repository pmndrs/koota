import { readArchetypeId, readRow } from '../archetype/row-pages';
import type { Archetype } from '../archetype/types';
import { runAtChange } from '../command/buffer';
import { ENTITY_ID_MASK } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { Trait } from '../trait/types';
import { getStride } from './schema';
import type { Schema } from './types';
import type { World } from '../world/types';

/**
 * The rows of the entities a field refers to, kept beside the field. The field holds entities,
 * which stay true while rows move. A walk that reads the referred entities reads their rows here
 * and goes straight to their column, without finding each entity.
 *
 * A row is written when its reference is written. Rows that move make the kept rows wrong, so
 * they are then left unused until the next structural change makes them again. A read never
 * changes them. An experiment and no public API.
 */
export type TargetRows = {
  /** The row of each referred entity, by the row of the holder and the place in its field. */
  rows: Int32Array;
  /** The archetype every referred entity is in, or 0 when there are none or several. */
  archetype: number;
  /** Whether the rows can be used. When they can't, they are made again at the next change. */
  current(): boolean;
};

export function targetRows(world: World, holder: Trait, field: string): TargetRows {
  const ctx = world[$internal];
  const graph = ctx.archetypes;
  const pages = graph.rows;
  const stride = getStride(holder.schema as Schema, field) || 1;
  const nodes = (world.query(holder) as unknown as { query: { nodes: Archetype[] } }).query.nodes;
  let source: Archetype | undefined;
  let sourceMoves = -1;
  let target: Archetype | undefined;
  let targetMoves = -1;
  // Several tables of holders or of referred entities are left to the reads by entity.
  let mixed = false;
  let stale = true;

  const column = () => {
    const store = holder[$internal].tableStore as Record<string, ArrayLike<number>[]> | undefined;
    return store?.[field][source!.id];
  };

  /** Writes the rows of one holder's references. */
  const write = (references: ArrayLike<number>, row: number) => {
    const rows = kept.rows;
    for (let k = 0; k < stride; k++) {
      const referred = references[row * stride + k] & ENTITY_ID_MASK;
      if (referred === 0) {
        rows[row * stride + k] = 0;
        continue;
      }
      const id = readArchetypeId(pages, referred);
      if (target === undefined) {
        target = graph.byId[id];
        targetMoves = target.moves;
        kept.archetype = id;
      } else if (id !== target.id) mixed = true;
      rows[row * stride + k] = readRow(pages, referred);
    }
  };

  const rebuild = () => {
    source = undefined;
    target = undefined;
    mixed = false;
    kept.archetype = 0;
    for (const node of nodes) {
      if (node.entities.length === 0) continue;
      if (source !== undefined) mixed = true;
      source = node;
    }
    stale = false;
    if (source === undefined || mixed) return;
    sourceMoves = source.moves;
    const references = column();
    if (references === undefined) return;
    const count = source.entities.length;
    if (kept.rows.length < source.capacity * stride)
      kept.rows = new Int32Array(source.capacity * stride);
    for (let row = 0; row < count; row++) write(references, row);
  };

  /** A reference that is written takes its row with it. */
  const update = (entity: Entity) => {
    if (stale || mixed) return;
    const id = entity & ENTITY_ID_MASK;
    if (source === undefined || readArchetypeId(pages, id) !== source.id) {
      stale = true;
      return;
    }
    const references = column();
    if (references === undefined || kept.rows.length < source.capacity * stride) {
      stale = true;
      return;
    }
    write(references, readRow(pages, id));
  };

  const kept: TargetRows = {
    rows: new Int32Array(0),
    archetype: 0,
    current() {
      if (
        !stale &&
        !mixed &&
        source !== undefined &&
        source.moves === sourceMoves &&
        (target === undefined || target.moves === targetMoves)
      ) {
        return true;
      }
      stale = true;
      runAtChange(ctx, rebuild);
      return false;
    },
  };

  world.onAdd(holder, update);
  world.onChange(holder, update);
  // Asking for the rows declares them, which is no read of the world.
  rebuild();
  return kept;
}
