import type { Archetype } from '../archetype/types';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { destroyTableEntities } from './bulk';
import type { QueryInstance, Table, TableHandles } from './types';

/**
 * The handles of a query's tables by archetype id. A query has one handle for each table, which
 * tables() hands out with the columns and a row names as its table. A table's offset is the
 * count of rows in the query's tables before it, so the offsets are found again once a row was
 * added, moved or removed anywhere.
 */
export function readTableHandles(query: QueryInstance): (Table | undefined)[] {
  const handles = (query.tableHandles ??= { revision: -1, byId: [] });
  if (handles.revision !== query.ctx.archetypes.revision) refreshTableHandles(query, handles);
  return handles.byId;
}

/** A table that changed gets a new handle, so a saved one never stands for other rows. */
function refreshTableHandles(query: QueryInstance, handles: TableHandles) {
  const { ctx } = query;
  const nodes = query.nodes!;
  const byId = handles.byId;
  let offset = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const count = node.entities.length;
    if (count === 0) continue;
    const table = byId[node.id] as { revision: number; offset: number } | undefined;
    if (table === undefined || table.revision !== node.version) {
      byId[node.id] = createTable(ctx, node, offset);
    } else if (table.offset !== offset) table.offset = offset;
    offset += count;
  }
  handles.revision = ctx.archetypes.revision;
}

function createTable(ctx: WorldContext, node: Archetype, offset: number): Table {
  const entities: readonly Entity[] = node.entities;
  const revision = node.version;
  function destroy(count: number) {
    // A saved method must never target replacement rows.
    if (node.version !== revision) {
      throw new Error('Koota: The table changed since tables() returned it. Call tables() again.');
    }
    destroyTableEntities(ctx, node, entities, count);
  }
  return {
    id: node.id,
    revision,
    count: entities.length,
    offset,
    entities,
    destroy,
    destroyAll() {
      destroy(entities.length);
    },
  };
}
