import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { tableSlot } from '../storage/table';
import type { TraitInstance } from '../trait/types';
import type { ViewBinding } from '../view/types';
import { columnPage, consecutiveStart } from './layout';
import type { QueryInstance, QueryPage } from './types';

type Group = {
  entities: Entity[];
  offsets: number[][];
  stores: QueryPage<any>['stores'];
};

type PageNode = {
  children: Map<number, PageNode>;
  group: Group | undefined;
};

/** Equal offsets share one index array even when the columns live in different stores. */
function sameRows(first: Uint16Array, rows: number[]) {
  if (first[0] !== rows[0] || first[first.length - 1] !== rows[first.length - 1]) return false;
  for (let i = 1; i < first.length - 1; i++) if (first[i] !== rows[i]) return false;
  return true;
}

/** Live table columns share one physical row, and sparse columns share the entity offset. */
export function gatherPages(
  query: QueryInstance,
  binding: ViewBinding,
  packed: TraitInstance[]
): QueryPage<any>[] {
  const columns = binding.instances;
  const mixed = packed.length !== columns.length;
  const slots = packed[0].table!.slots;
  const byPage: (Group[] | undefined)[] = [];
  const groups: Group[] = [];
  const { dense, length } = query.exposed;
  for (let i = 0; i < length; i++) {
    const entity = dense[i] as Entity;
    const eid = getEntityId(entity);
    const sparsePage = eid >>> 10;
    const slot = Math.max(0, (slots[sparsePage]?.[eid & 1023] ?? 0) - 1);
    for (let j = 1; j < packed.length; j++) {
      // Retained and optional columns can each have a different location.
      if (Math.max(0, tableSlot(packed[j], eid)) !== slot) return gatherIndependent(query, binding);
    }
    const tablePage = slot >>> 10;
    const bucket = (byPage[mixed ? sparsePage : 0] ??= []);
    let group = bucket[tablePage];
    if (!group) {
      bucket[tablePage] = group = {
        entities: [],
        offsets: mixed ? [[], []] : [[]],
        stores: columns.map((column) => columnPage(column, column.table ? tablePage : sparsePage)),
      };
      groups.push(group);
    }
    group.entities.push(entity);
    group.offsets[0].push(slot & 1023);
    if (mixed) group.offsets[1].push(eid & 1023);
  }

  return groups.map(({ entities, stores, offsets }, index) => {
    const tableRows = Uint16Array.from(offsets[0]);
    const sparseRows =
      mixed && !sameRows(tableRows, offsets[1]) ? Uint16Array.from(offsets[1]) : tableRows;
    return {
      index,
      entities,
      stores,
      start: sparseRows === tableRows ? consecutiveStart(tableRows) : undefined,
      indices: columns.map((column) => (column.table ? tableRows : sparseRows)),
    };
  });
}

/** Group by every selected page when retained or optional values are in independent locations. */
function gatherIndependent(query: QueryInstance, binding: ViewBinding): QueryPage<any>[] {
  const columns = binding.instances;
  const groups: Group[] = [];
  const root: PageNode = { children: new Map(), group: undefined };
  const slots = new Array<number>(columns.length);
  const { dense, length } = query.exposed;
  for (let i = 0; i < length; i++) {
    const entity = dense[i] as Entity;
    const eid = getEntityId(entity);
    let node = root;
    for (let j = 0; j < columns.length; j++) {
      const column = columns[j];
      const slot = column.table ? Math.max(0, tableSlot(column, eid)) : eid;
      slots[j] = slot;
      const page = slot >>> 10;
      let next = node.children.get(page);
      if (!next) node.children.set(page, (next = { children: new Map(), group: undefined }));
      node = next;
    }

    let group = node.group;
    if (!group) {
      group = node.group = {
        entities: [],
        offsets: columns.map(() => []),
        stores: columns.map((column, j) => columnPage(column, slots[j] >>> 10)),
      };
      groups.push(group);
    }
    group.entities.push(entity);
    for (let j = 0; j < slots.length; j++) group.offsets[j].push(slots[j] & 1023);
  }
  return groups.map(({ entities, stores, offsets }, index) => {
    const first = Uint16Array.from(offsets[0]);
    const indices = offsets.map((rows, j) =>
      j === 0 || sameRows(first, rows) ? first : Uint16Array.from(rows)
    );
    const start = indices.every((rows) => rows === first) ? consecutiveStart(first) : undefined;
    return { index, entities, stores, indices, start };
  });
}
