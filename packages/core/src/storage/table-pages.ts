import { PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { columnPage } from '../query/layout';
import { gatherPages } from '../query/column-pages';
import { isModifier } from '../query/query';
import type { QueryInstance, QueryPage } from '../query/types';
import type { Trait, TraitInstance } from '../trait/types';
import type { ViewBinding } from '../view/types';
import type { Archetype, TableStorage } from './table';

type Plan = {
  storage: TableStorage;
  matches: ((table: Archetype) => boolean) | undefined;
  tables: Archetype[];
  known: number;
  version: number;
  queryVersion: number;
  deferred: boolean;
  pages: QueryPage<any>[];
  packed: TraitInstance[];
  chunks: WeakMap<Entity[], QueryPage<any>>;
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

function buildPages(query: QueryInstance, binding: ViewBinding, plan: Plan) {
  if (!plan.matches || query.ctx.deferDepth !== 0) return gatherPages(query, binding, plan.packed);
  if (plan.known !== plan.storage.tables.size) {
    plan.tables = Array.from(plan.storage.tables.values()).filter(plan.matches);
    plan.known = plan.storage.tables.size;
  }
  let count = 0;
  for (const table of plan.tables) {
    count += table.length;
    if (table.length && !binding.instances.every((instance) => table.traits.includes(instance))) {
      return gatherPages(query, binding, plan.packed);
    }
  }
  // IsExcluded can narrow the visible membership of an otherwise matching table.
  if (count !== query.exposed.length) return gatherPages(query, binding, plan.packed);
  const pages: QueryPage<any>[] = [];
  for (const table of plan.tables) {
    for (let block = 0; block * PAGE_SIZE < table.length; block++) {
      const entities = table.entities[block];
      let page = plan.chunks.get(entities);
      if (page?.index !== pages.length || page.indices[0].length !== entities.length) {
        const rows = entities.length === PAGE_SIZE ? indices : indices.subarray(0, entities.length);
        page = {
          index: pages.length,
          entities,
          start: 0,
          stores:
            page?.stores ??
            binding.instances.map((instance) => columnPage(instance, table.pages[block])),
          indices: binding.instances.map(() => rows),
        };
        plan.chunks.set(entities, page);
      }
      pages.push(page);
    }
  }
  return pages;
}

export function getTablePages(query: QueryInstance, binding: ViewBinding) {
  const storage = query.ctx.tables!;
  let plan = plans.get(binding);
  if (!plan || plan.storage !== storage) {
    const packed = binding.instances.filter((instance) => instance.table);
    plan = {
      storage,
      matches: packed.length === binding.instances.length ? tableMatcher(query) : undefined,
      tables: [],
      known: 0,
      version: -1,
      queryVersion: -1,
      deferred: false,
      pages: [],
      packed,
      chunks: new WeakMap(),
    };
    plans.set(binding, plan);
  }
  if (
    plan.version !== storage.version ||
    plan.queryVersion !== query.version ||
    (plan.deferred && query.ctx.deferDepth === 0)
  ) {
    plan.pages = buildPages(query, binding, plan);
    // A gathered snapshot can be reused in the scope. Outside it, try the native chunks again.
    plan.deferred = plan.matches !== undefined && query.ctx.deferDepth !== 0;
    plan.version = storage.version;
    plan.queryVersion = query.version;
  }
  return plan.pages;
}
