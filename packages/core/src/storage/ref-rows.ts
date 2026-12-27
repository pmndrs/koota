import type { Archetype } from '../archetype/types';
import { runAtChange, runAtRest } from '../command/buffer';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { Trait } from '../trait/types';
import type { World } from '../world/types';
import { getStride } from './schema';
import type { Schema } from './types';

/**
 * The rows of the entities a field of a table trait refers to, kept by the row of the holder.
 * The field holds entities, which stay true while rows move. A walk that reads a trait of the
 * referred entities takes their rows from here and goes to the column, without finding them.
 *
 * A row is written by the write of its reference, in a set and in the row a spawn or an add
 * fills. Beside each row is the entity it was found for. A walk uses a row only while the field
 * still holds that entity, so a write the engine did not see costs a read by entity and no more.
 * There is no row where there is no entity, where it is not in the one archetype the rows are
 * kept for, and where nothing was written.
 *
 * A row that leaves an archetype of the holders or of the referred entities makes the rows
 * wrong. A walk then reads by entity. The rows are made again when the change that moved a row
 * comes to rest, as long as walks used them since they were last made. Otherwise they wait for
 * a walk to ask and are made at the next structural change. Rows that keep going out of date
 * unused are made less and less often. A read never changes them.
 *
 * An experiment and no public API.
 */
export type RefRows = {
  /** By the id of the holder's archetype: the row of each referred entity. */
  rows: (Int32Array | undefined)[];
  /** Laid out like the rows: the entity each row was found for, or NaN where there is no row. */
  owners: (Float64Array | undefined)[];
  /** The archetype the rows are kept for, or 0 while no reference was written. */
  to: number;
  /** Whether a walk can use the rows. */
  use(): boolean;
};

export function refRows(world: World, holder: Trait, field: string): RefRows {
  const ctx = world[$internal];
  const instance = getTraitInstance(ctx.traitInstances, holder) ?? ensureTraitInstance(ctx, holder);
  const stride = getStride(holder.schema as Schema, field) || 1;
  const nodes = (world.query(holder) as unknown as { query: { nodes: Archetype[] } }).query.nodes;
  // The archetypes whose rows the kept rows depend on, and how often rows had left each.
  const watched: Archetype[] = [];
  const stamps: number[] = [];
  let used = true;
  let pending = false;
  let asked = 0;
  let patience = 0;

  const watch = (archetype: Archetype) => {
    watched.push(archetype);
    stamps.push(archetype.moves);
    (archetype.movers ??= []).includes(moved) || archetype.movers.push(moved);
  };

  const kept: RefRows = {
    rows: [],
    owners: [],
    to: 0,
    use() {
      if (holds()) {
        used = true;
        return true;
      }
      if (!pending && ++asked > patience) {
        pending = true;
        runAtChange(ctx, rebuild);
      }
      return false;
    },
  };

  // The columns of the field by archetype, taken again when the trait changes its store.
  let store: unknown;
  let columns: ArrayLike<number>[] = [];
  const rowsBy = kept.rows;
  const ownersBy = kept.owners;

  const grow = (from: number, end: number) => {
    const archetype = ctx.archetypes.byId[from];
    const length = Math.max(archetype.capacity * stride, end);
    const rows = new Int32Array(length);
    const owners = new Float64Array(length).fill(NaN);
    if (rowsBy[from] === undefined) watch(archetype);
    else {
      rows.set(rowsBy[from]!);
      owners.set(ownersBy[from]!);
    }
    rowsBy[from] = rows;
    ownersBy[from] = owners;
    return rows;
  };

  /** Writes the rows of the references one holder has. */
  const keep = (from: number, row: number) => {
    if (instance.store !== store) {
      store = instance.store;
      columns = (store as Record<string, ArrayLike<number>[]>)[field];
    }
    const references = columns[from];
    const end = (row + 1) * stride;
    let rows = rowsBy[from];
    if (rows === undefined || rows.length < end) rows = grow(from, end);
    const owners = ownersBy[from]!;
    const pages = ctx.archetypes.rows;
    const to = kept.to;
    for (let i = row * stride; i < end; i++) {
      const referred = references[i] as Entity;
      // A handle is taken as it is, as a read by entity takes it outside development.
      if (referred > 0) {
        const id = referred & 0xffffff;
        const words = pages[id >>> 10];
        const slot = (id & 1023) << 1;
        if (words[slot] === to) {
          rows[i] = words[slot + 1];
          owners[i] = referred;
          continue;
        }
        if (to === 0 && words[slot] !== 0) {
          kept.to = words[slot];
          watch(ctx.archetypes.byId[kept.to]);
          return keep(from, row);
        }
      }
      owners[i] = NaN;
    }
  };

  const holds = () => {
    for (let i = 0; i < watched.length; i++) if (watched[i].moves !== stamps[i]) return false;
    return true;
  };

  const rebuild = () => {
    pending = false;
    // Rows that went out of date unused wait longer for the next walk that asks.
    patience = used ? 0 : Math.min(patience * 2 + 1, 1024);
    used = false;
    asked = 0;
    watched.length = 0;
    stamps.length = 0;
    kept.to = 0;
    for (let i = 0; i < kept.owners.length; i++) kept.owners[i]?.fill(NaN);
    for (const node of nodes) {
      const count = node.entities.length;
      if (count === 0 && kept.rows[node.id] === undefined) continue;
      if (kept.rows[node.id] !== undefined) watch(node);
      for (let row = 0; row < count; row++) keep(node.id, row);
    }
  };

  /** A row left an archetype the rows depend on. */
  function moved() {
    if (pending || !used) return;
    pending = true;
    runAtRest(ctx, rebuild);
  }

  // The engine's own writes of the trait write the rows with them.
  instance.rowWritten = keep;
  // Asking for the rows declares them, which is no read of the world.
  rebuild();
  used = true;
  return kept;
}
