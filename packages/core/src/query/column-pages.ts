import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { tableSlot } from '../storage/table';
import { getTablePages } from '../storage/table-pages';
import type { EntitySource, ViewBinding } from '../view/types';
import { columnPage, getQueryPages } from './layout';
import type { QueryColumnPage, QueryInstance } from './types';

type Group = {
  entities: Entity[];
  offsets: number[][];
  stores: QueryColumnPage<any>['stores'];
};

type PageNode = {
  children: Map<number, PageNode>;
  group: Group | undefined;
};

const caches = new WeakMap<
  ViewBinding,
  { version: number; layout: number; pages: QueryColumnPage<any>[] }
>();

export function getColumnPages(query: QueryInstance, source: EntitySource, binding: ViewBinding) {
  const layout = query.ctx.tables?.version ?? 0;
  const cached = caches.get(binding);
  if (cached?.version === query.version && cached.layout === layout) return cached.pages;
  const columns = binding.instances;
  const shared = columns.every((column) => !column.table)
    ? getQueryPages(query, source, binding)
    : getTablePages(query, binding);
  const pages = shared
    ? shared.map((page) => ({
        ...page,
        indices: columns.map(() => page.indices) as QueryColumnPage<any>['indices'],
      }))
    : groupPages(source, binding);
  caches.set(binding, { version: query.version, layout, pages });
  return pages;
}

/** A group binds one native page per column. Their row offsets may differ. */
function groupPages(source: EntitySource, binding: ViewBinding): QueryColumnPage<any>[] {
  const columns = binding.instances;
  const groups: Group[] = [];
  const root: PageNode = { children: new Map(), group: undefined };
  const slots = new Array<number>(columns.length);
  for (let i = 0; i < source.length; i++) {
    const entity = source.dense[i] as Entity;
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
        stores: columns.map((column, j) =>
          columnPage(column.store, column, slots[j] >>> 10)
        ) as QueryColumnPage<any>['stores'],
      };
      groups.push(group);
    }
    group.entities.push(entity);
    for (let j = 0; j < slots.length; j++) group.offsets[j].push(slots[j] & 1023);
  }
  return groups.map((group, index) => ({
    index,
    entities: group.entities,
    stores: group.stores,
    indices: group.offsets.map((offsets) =>
      Uint16Array.from(offsets)
    ) as QueryColumnPage<any>['indices'],
  }));
}
