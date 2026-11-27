import { getEntityId, PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { isModifier } from '../query/query';
import type { QueryInstance, QueryPage } from '../query/types';
import type { Trait, TraitInstance } from '../trait/types';
import type { ViewBinding } from '../view/types';
import { tableSlot, type Archetype, type TableStorage } from './table';

type Plan = {
  storage: TableStorage;
  matches: ((table: Archetype) => boolean) | undefined;
  tables: Archetype[];
  known: number;
  version: number;
  queryVersion: number;
  pages: QueryPage<any>[] | undefined;
};

const plans = new WeakMap<ViewBinding, Plan>();
const indices = Uint16Array.from({ length: PAGE_SIZE }, (_, i) => i);

/** A table signature decides ordinary required and excluded table terms. */
function tableMatcher(query: QueryInstance) {
  const required: TraitInstance[] = [];
  const excluded: TraitInstance[] = [];
  for (const term of query.parameters) {
    if (typeof term === 'function' && (term as Trait)[$internal]?.table) {
      required.push(query.ctx.traitInstances[(term as Trait).id]!);
    } else if (
      isModifier(term) &&
      term.type === 'not' &&
      term.pairs === null &&
      term.traits.every((trait) => trait[$internal].table)
    ) {
      for (const trait of term.traits) excluded.push(query.ctx.traitInstances[trait.id]!);
    } else return;
  }
  if (required.length === 0) return;
  return (table: Archetype) =>
    required.every((t) => table.traits.includes(t)) &&
    excluded.every((t) => !table.traits.includes(t));
}

function pageStores(binding: ViewBinding, id: number): QueryPage<any>['stores'] {
  return binding.stores.map((store) =>
    Array.isArray(store)
      ? store[id]
      : Object.fromEntries(Object.entries(store).map(([key, values]) => [key, values[id]]))
  ) as QueryPage<any>['stores'];
}

/** For a sparse filter or tracking query, group its matched entities by physical page. */
function gather(query: QueryInstance, binding: ViewBinding) {
  const groups = new Map<number, { entities: Entity[]; offsets: number[] }>();
  const { dense, length } = query.exposed;
  for (let i = 0; i < length; i++) {
    const entity = dense[i] as Entity;
    const eid = getEntityId(entity);
    const slot = tableSlot(binding.instances[0], eid);
    if (slot < 0) return;
    for (let j = 1; j < binding.instances.length; j++) {
      if (tableSlot(binding.instances[j], eid) !== slot) return;
    }
    const id = slot >>> 10;
    let group = groups.get(id);
    if (!group) groups.set(id, (group = { entities: [], offsets: [] }));
    group.entities.push(entity);
    group.offsets.push(slot & 1023);
  }
  return Array.from(groups, ([id, group], index) => ({
    index,
    stores: pageStores(binding, id),
    entities: group.entities,
    indices: Uint16Array.from(group.offsets),
  }));
}

function buildPages(query: QueryInstance, binding: ViewBinding, plan: Plan) {
  if (!plan.matches || query.ctx.deferDepth !== 0) return gather(query, binding);
  if (plan.known !== plan.storage.tables.size) {
    plan.tables = Array.from(plan.storage.tables.values()).filter(plan.matches);
    plan.known = plan.storage.tables.size;
  }
  let count = 0;
  for (const table of plan.tables) {
    count += table.length;
    if (table.length && !binding.instances.every((instance) => table.traits.includes(instance))) {
      return gather(query, binding);
    }
  }
  // IsExcluded can narrow the visible membership of an otherwise matching table.
  if (count !== query.exposed.length) return gather(query, binding);
  const pages: QueryPage<any>[] = [];
  for (const table of plan.tables) {
    for (let block = 0; block * PAGE_SIZE < table.length; block++) {
      const entities = table.entities[block];
      pages.push({
        index: pages.length,
        stores: pageStores(binding, table.pages[block]),
        indices: indices.subarray(0, entities.length),
        entities,
      });
    }
  }
  return pages;
}

export function getTablePages(query: QueryInstance, binding: ViewBinding) {
  if (!binding.instances.every((instance) => instance.table)) return;
  const storage = query.ctx.tables!;
  let plan = plans.get(binding);
  if (!plan || plan.storage !== storage) {
    plan = {
      storage,
      matches: tableMatcher(query),
      tables: [],
      known: 0,
      version: -1,
      queryVersion: -1,
      pages: undefined,
    };
    plans.set(binding, plan);
  }
  if (plan.version !== storage.version || plan.queryVersion !== query.version) {
    plan.pages = buildPages(query, binding, plan);
    plan.version = storage.version;
    plan.queryVersion = query.version;
  }
  return plan.pages;
}
