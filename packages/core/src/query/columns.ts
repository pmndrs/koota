import { getArchetypeColumns } from '../archetype/rows';
import { getEntityId } from '../entity/handle';
import { $internal } from '../internal';
import { holdsTrait } from '../trait/membership';
import type { ViewBinding } from '../view/types';
import type { WorldContext } from '../world/types';
import { layoutQueryTables } from './table-layout';
import type { ColumnGlobals, QueryInstance, SelectionLayout } from './types';

/**
 * A walk with no world terms needs no buffer. If a required term is missing, undefined skips
 * the walk. Otherwise each nesting depth reuses its own records and their tuples.
 */
export function readGlobals(ctx: WorldContext, binding: ViewBinding, buffer?: unknown[]) {
  const { globals } = binding.layout!;
  if (globals === null) return null;
  if (ctx.worldEntity === null) return;
  const eid = getEntityId(ctx.worldEntity);
  const values = buffer ?? (globals.buffers[binding.walkDepth] ??= []);
  for (let i = 0; i < globals.terms.length; i++) {
    const { instance, at } = globals.terms[i];
    if (!holdsTrait(ctx, eid, instance)) return;
    if (at < 0) continue;
    const { cursor, get } = instance.trait[$internal];
    if (cursor === undefined) values[i] = get(ctx, eid, instance.store);
    else {
      const copy = (values[i] ??= cursor.createCopy());
      cursor.readCopy(ctx, eid, instance.store, copy);
    }
  }
  return values;
}

/** Insert world values in selection order, leaving the column indices alone. */
export function columnArguments<T>(columns: T[], globals: ColumnGlobals, values: T[]): T[] {
  const args = columns.slice();
  for (let i = 0; i < globals.terms.length; i++) {
    const { at } = globals.terms[i];
    if (at >= 0) args.splice(at, 0, values[i]);
  }
  return args;
}

/** Both column walks borrow the same pages and the row counts from the start of the walk. */
export function tableRuns(query: QueryInstance, binding: ViewBinding, layout: SelectionLayout) {
  layoutQueryTables(query, layout);
  const { runs, stores } = layout;
  if (runs === null) return null;
  for (let r = 0; r < runs.length; r += 3) {
    const id = runs[r];
    stores[id] ??= binding.instances.map((instance) => getArchetypeColumns(instance, id));
  }
  return runs;
}

export function writableGlobalError() {
  return new Error(
    'Koota: eachRow() and tables() can only read a trait of the world. Use R(Global(T)) to read it, or each() to write it.'
  );
}

/** A trait a column walk needs in the tables is still outside them, and its rows cannot move yet. */
export function heldRowsError(method: string) {
  return new Error(
    `Koota: ${method}() has to bring a trait back to the tables, and rows cannot move while a walk, a hook or a borrowed table holds them. Call ${method}() on this query first, or declare the storage of its traits 'table'.`
  );
}

/** Invalidate dependent sorts even though column writes do not send change events. */
export function markColumnWrites(binding: ViewBinding) {
  const written = binding.written;
  for (let i = 0; i < written.length; i++) written[i].version++;
}
