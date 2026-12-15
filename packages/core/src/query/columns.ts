import { getArchetypeColumns } from '../archetype/rows';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { createLocatedAccessors } from '../storage/accessors';
import { createColumn, createPage } from '../storage/stores';
import type { Column, Schema } from '../storage/types';
import { holdsTrait } from '../trait/membership';
import type { TraitInstance } from '../trait/types';
import type { ViewBinding } from '../view/types';
import type { WorldContext } from '../world/types';
import { layoutQueryTables } from './table-layout';
import type { ColumnGlobals, GatheredColumns, QueryInstance, SelectionLayout } from './types';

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

/** Invalidate dependent sorts even though column writes do not send change events. */
export function markColumnWrites(binding: ViewBinding) {
  const written = binding.written;
  for (let i = 0; i < written.length; i++) written[i].version++;
}

/** Temporary columns for rows that cannot share a table until storage can move. */
export function gatherColumns(
  ctx: WorldContext,
  binding: ViewBinding,
  layout: SelectionLayout,
  entities: readonly Entity[],
  length: number,
  values: unknown[] | null,
  columns: GatheredColumns
) {
  const args: unknown[] = [];
  for (let i = 0; i < binding.instances.length; i++) {
    const instance = binding.instances[i];
    let column = columns.get(instance);
    if (column === undefined) {
      column = gatherColumn(ctx, layout, instance, i, entities, length);
      columns.set(instance, column);
    }
    if (binding.written.includes(instance)) column.writable = true;
    args.push(column.page);
  }
  return values === null ? args : columnArguments(args, layout.globals!, values);
}

export function writeBackColumns(columns: GatheredColumns) {
  for (const [instance, column] of columns) {
    if (!column.writable) continue;
    column.writeBack();
    // A nested selection can finish before the shared temporary table writes back.
    instance.version++;
  }
}

/** Write only changed rows so other edits to untouched records survive. */
function gatherColumn(
  ctx: WorldContext,
  layout: SelectionLayout,
  instance: TraitInstance,
  index: number,
  entities: readonly Entity[],
  length: number
) {
  const { get, set, createStore } = instance.trait[$internal];
  const from = instance.store;
  if (Array.isArray(from)) {
    const page = new Array<unknown>(length);
    for (let row = 0; row < length; row++) page[row] = get(ctx, getEntityId(entities[row]), from);
    const was = page.slice();
    return {
      page,
      writable: false,
      writeBack() {
        for (let row = 0; row < length; row++) {
          if (page[row] !== was[row]) set(ctx, getEntityId(entities[row]), from, page[row]);
        }
      },
    };
  }

  const schema = instance.schema as Record<string, unknown>;
  const store = createStore() as Record<string, Column[]>;
  for (const key in store) store[key][0] = createColumn(schema[key], length);
  const scratch = (layout.scratch ??= []);
  const access = (scratch[index] ??= createLocatedAccessors(
    schema as Schema,
    'var p = 0, o = index;'
  ));
  for (let row = 0; row < length; row++) {
    access.set(ctx, row, store, get(ctx, getEntityId(entities[row]), from));
  }
  const was: Record<string, Column> = {};
  for (const key in store) was[key] = store[key][0].slice();
  return {
    page: createPage(store, 0),
    writable: false,
    writeBack() {
      for (let row = 0; row < length; row++) {
        let changed = false;
        for (const key in store) {
          const column = store[key][0];
          const stride = column.length / length;
          for (let c = row * stride, end = c + stride; c < end; c++) {
            if (column[c] !== was[key][c]) changed = true;
          }
        }
        if (changed) set(ctx, getEntityId(entities[row]), from, access.get(ctx, row, store));
      }
    },
  };
}
