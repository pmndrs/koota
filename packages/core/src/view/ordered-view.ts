import { assertsEnabled } from '../build-flags';
import { beginDefer, endDefer } from '../command/buffer';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { listeners } from '../hook/hook';
import type { Identifier, IdentifierPair } from '../identifier/types';
import {
  addTraitsToView,
  destroySomeViewEntities,
  destroyViewEntities,
  removeTraitsFromView,
} from '../query/bulk';
import { ownParameters } from '../query/query';
import type { QueryParameter, QueryView } from '../query/types';
import { ensureTraitInstance } from '../trait/registry';
import type { RelationPair } from '../relation/types';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { storageEpoch } from '../trait/trait';
import { ensureViewBinding, entityBinding, matchesViewBinding, selectViewBinding } from './binding';
import { EntityView } from './entity-view';
import { endEach, takeIterationBuffers, walkDetecting } from './iteration';
import type {
  Callback,
  EntityComparator,
  EntitySource,
  Lookup,
  OrderedView,
  SortKeySelector,
  ViewBinding,
} from './types';

/** Owns order independently of trait storage. Active walks retain their original sequence. */
export class OrderedSource implements EntitySource {
  dense: Entity[];
  /** Callback walks in progress. */
  iterating = 0;
  /** Readers of the current array. A write replaces it while nonzero. */
  readers = 0;
  views: ListView[] = [];
  dropped: Entity | undefined = undefined;
  droppedSet: Set<Entity> | undefined = undefined;

  constructor(entities: Entity[] = []) {
    this.dense = entities;
  }

  get length() {
    if (this.dropped !== undefined) this.compact();
    return this.dense.length;
  }

  /** Copy only when a walk or an iterator may still read the current array. */
  write(): Entity[] {
    if (this.dropped !== undefined) this.compact();
    if (this.iterating !== 0 || this.readers !== 0) {
      this.dense = this.dense.slice();
      this.readers = 0;
    }
    return this.dense;
  }

  /**
   * Notes an entity to leave the sequence when it is next read, so dropping many in a row
   * costs one pass. Returns false when the sequence is empty and holds nothing to drop.
   */
  drop(entity: Entity): boolean {
    if (this.dropped === undefined) {
      const dense = this.dense;
      const last = dense.length - 1;
      if (last === -1) return false;
      // A destroy cascade drops from the end. The last entity leaves at once with nothing noted,
      // unless a walk or an iterator may still read this array.
      if (dense[last] === entity && this.iterating === 0 && this.readers === 0) {
        dense.pop();
        return true;
      }
      this.dropped = entity;
    } else {
      (this.droppedSet ??= new Set([this.dropped])).add(entity);
    }
    return true;
  }

  /** Removes the noted entities. An array an active walk still reads is replaced, not edited. */
  compact(): void {
    const { droppedSet } = this;
    const dropped = this.dropped!;
    this.dropped = undefined;
    this.droppedSet = undefined;
    if (droppedSet === undefined) {
      const index = this.dense.indexOf(dropped);
      if (index === -1) return;
      if (this.iterating !== 0 || this.readers !== 0) {
        this.dense = this.dense.slice();
        this.readers = 0;
      }
      this.dense.splice(index, 1);
      return;
    }
    const entities = this.dense;
    if (this.iterating !== 0 || this.readers !== 0) {
      this.dense = entities.filter((entity) => !droppedSet.has(entity));
      this.readers = 0;
      return;
    }
    let kept = 0;
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      if (!droppedSet.has(entity)) entities[kept++] = entity;
    }
    entities.length = kept;
  }
}

/** The same walker serves sorted queries and the sequence held by an ordered trait. */
export class ListView extends EntityView {
  declare source: OrderedSource;

  constructor(ctx: WorldContext, source: OrderedSource, binding: ViewBinding = entityBinding) {
    super(ctx, binding, source, source);
  }

  override getSource(): OrderedSource {
    if (this.source.dropped !== undefined) this.source.compact();
    return this.source;
  }

  /**
   * The entity at a place in the order. A negative index counts from the end. Only a view that
   * owns an order has places, so a query view has no such read.
   */
  at(index: number): Entity | undefined {
    const { dense, length } = this.getSource();
    index = Math.trunc(index) || 0;
    if (index < 0) index += length;
    return index >= 0 && index < length ? (dense[index] as Entity) : undefined;
  }

  select(this: SortedView, ...params: QueryParameter[]): SortedView;
  select(...params: QueryParameter[]): ListView;
  select(...params: QueryParameter[]): ListView {
    const { ctx, source } = this;
    for (const view of source.views) {
      if (matchesViewBinding(ctx, this.binding.scope, params, view.binding)) return view;
    }
    // A selection shares the sequence. Only the relation owner can edit it.
    const View = source instanceof SortedSource ? SortedView : ListView;
    const view = new View(ctx, source, selectViewBinding(this, params));
    source.views.push(view);
    return view;
  }
}

/**
 * Walks an ordered relation's list with a selection written out at one place in the code. The
 * place keeps the binding of the world and the system that ran it last, so no view of the list
 * is looked for. It is no public API.
 */
export function createListWalk(...parameters: QueryParameter[]) {
  ownParameters.add(parameters);
  let root: WorldContext['inlineQueries'] | null = null;
  let system: ViewBinding['system'] = null;
  let binding: ViewBinding;
  return (list: ListView, callback: Callback) => {
    const { ctx } = list;
    if (root !== ctx.inlineQueries || system !== ctx.system) {
      binding = ensureViewBinding(ctx, null, parameters, ctx.system, true);
      root = ctx.inlineQueries;
      system = ctx.system;
    }
    // A walk that steps the world's schedule keeps its round on the view of its list.
    if (ctx.deferDepth === 0 && binding.written.length !== 0) {
      list.select(...parameters).each(callback);
      return;
    }
    const { dense } = list.getSource();
    if (dense.length === 0) return;
    const buffers = takeIterationBuffers(binding);
    beginDefer(ctx);
    if (binding.untracked === ctx.trackingRevision) {
      // The untracked walk ends itself when the callback throws.
      buffers.iterators!.each(ctx, dense, dense.length, callback, buffers, binding.stores);
      endEach(ctx, buffers);
    } else {
      walkDetecting(ctx, binding, dense, dense.length, callback, buffers);
    }
  };
}

class SortedView extends ListView implements OrderedView<any> {
  declare source: SortedSource;
  /**
   * Only a query sorts, so the base is a query view. The query view with this selection has the
   * get and the tables.
   */
  selected: QueryView<any>;

  constructor(ctx: WorldContext, source: SortedSource, binding: ViewBinding) {
    super(ctx, source, binding);
    this.selected = (source.base as unknown as QueryView).select(...binding.params);
  }

  get entities(): readonly Entity[] {
    return this.source.ensure();
  }

  destroy(count: number) {
    destroySomeViewEntities(this, count);
  }

  destroyAll() {
    destroyViewEntities(this);
  }

  add(...traits: ConfigurableTrait[]) {
    addTraitsToView(this, traits);
  }

  remove(...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]) {
    removeTraitsFromView(this, traits);
  }

  /** A new order of the same entities, with this view's selection. */
  sort(compare: EntityComparator, deps: readonly Trait[] = []): OrderedView<any> {
    return sortView(this.source.base, compare, deps).select(...this.binding.params);
  }

  sortBy<C extends Trait>(trait: C, selector: SortKeySelector<C>): OrderedView<any> {
    return sortByView(this.source.base, trait, selector as SortKeySelector).select(
      ...this.binding.params
    );
  }

  override getSource() {
    this.source.ensure();
    return this.source;
  }

  /**
   * The get of the query view with this selection. An entity is found where it is stored, so the
   * order has no say, and the query view is the one a change of storage gives a new lookup.
   */
  get get(): Lookup {
    return this.selected.get as Lookup;
  }

  /** Tables are visited whole and as they are stored, so the order has no say here. */
  tables() {
    return this.selected.tables();
  }

  invalidate() {
    this.source.dirty = true;
  }

  /** A sorted view holds the entities of the view it sorts. */
  override has(entity: Entity) {
    return this.source.base.has(entity);
  }
}

class SortedSource extends OrderedSource {
  base: EntityView;
  /** What orders the sequence. Null leaves the entities in the order the base gives them. */
  sorter: EntityComparator | SortedKeys | null;
  traits: Trait[];
  instances: TraitInstance[];
  revisions: number[];
  revision = -1;
  dirty = true;
  refreshing = false;

  constructor(
    base: EntityView,
    sorter: EntityComparator | SortedKeys | null,
    traits: readonly Trait[]
  ) {
    super();
    this.base = base;
    this.sorter = sorter;
    this.traits = traits.slice();
    this.instances = this.traits.map((trait) => ensureTraitInstance(base.ctx, trait));
    for (const instance of this.instances) {
      if (instance.sorted) continue;
      instance.sorted = true;
      listeners.revision++;
    }
    this.revisions = this.traits.map(() => -1);
  }

  ensure() {
    if (this.iterating !== 0 || this.refreshing) return this.dense;
    const revision = this.base.getRevision();
    const rebuild = revision !== this.revision;
    // A comparator with no traits named may read anything, so it sorts again on every access. A
    // sequence with no order follows the base alone.
    let dirty = rebuild || this.dirty || (this.sorter !== null && this.instances.length === 0);
    for (let i = 0; i < this.instances.length; i++) {
      if (this.instances[i].version !== this.revisions[i]) dirty = true;
    }
    if (dirty) this.refresh(revision, rebuild);
    return this.dense;
  }

  /** Keep copying and sorting outside the cache check that traversal callers inline. */
  private refresh(revision: number, rebuild: boolean) {
    this.refreshing = true;
    try {
      // Capture before user callbacks, so writes inside them invalidate the next access.
      for (let i = 0; i < this.instances.length; i++) this.revisions[i] = this.instances[i].version;
      this.dirty = true;
      // Keep the previous sequence until sorting succeeds.
      let entities: Entity[];
      const { sorter } = this;
      // The kept list is filled again in place unless a loop still reads it.
      if (sorter === null) entities = this.base.gather(this.readers !== 0 ? undefined : this.dense);
      else if (typeof sorter !== 'function') {
        // The sorter recycles the published array as scratch, which an iterator may still read.
        entities = sorter.sort(rebuild ? this.base : this, this.readers !== 0 ? [] : this.dense);
      } else {
        entities = rebuild ? this.base.gather() : this.dense.slice();
        entities.sort(sorter);
      }
      this.dense = entities;
      this.readers = 0;
      this.revision = revision;
      this.dirty = false;
    } finally {
      this.refreshing = false;
    }
  }
}

/** Reuses sort buffers while keeping the published order separate until refresh succeeds. */
class SortedKeys {
  dense: Entity[] = [];
  private output: Entity[] = [];
  values: number[] = [];
  scratch: number[] = [];
  runs: number[] = [];
  ctx: WorldContext;
  collect: (entities: readonly Entity[]) => void;

  constructor(ctx: WorldContext, trait: Trait, selector: SortKeySelector) {
    this.ctx = ctx;
    const instance = ensureTraitInstance(ctx, trait);
    const visit = (value: Parameters<SortKeySelector>[0], index: number) => {
      const key = selector(value);
      if (assertsEnabled && (typeof key !== 'number' || Number.isNaN(key))) {
        throw new Error('Koota: [SORT_KEY] A sortBy selector must return a number other than NaN.');
      }
      this.values[index] = key;
    };
    // The reader is compiled on the first nonempty refresh and again when the trait's storage
    // has changed.
    let reader: ((entities: readonly Entity[]) => void) | undefined;
    let readerEpoch = -1;
    this.collect = (entities) => {
      const { cursor, get } = instance.context;
      const store = instance.store;
      if (cursor && entities.length !== 0) {
        if (readerEpoch !== storageEpoch) {
          reader = instance.splits
            ? cursor.createTableReader(ctx.archetypes.rows, store, visit as never)
            : cursor.createReader(store, visit);
          readerEpoch = storageEpoch;
        }
        return reader!(entities);
      }
      for (let i = 0; i < entities.length; i++) {
        visit(get(ctx, getEntityId(entities[i]), store), i);
      }
    };
  }

  /** Returns the next order without modifying published, which becomes scratch only on success. */
  sort(source: EntityView | OrderedSource, published: Entity[]): Entity[] {
    const entities = this.dense;
    let count: number;
    if (source instanceof EntityView) {
      source.gather(entities);
      count = entities.length;
    } else {
      const { dense } = source;
      count = source.length;
      for (let i = 0; i < count; i++) entities[i] = dense[i] as Entity;
      while (entities.length > count) entities.pop();
    }
    beginDefer(this.ctx);
    try {
      this.collect(entities);
    } finally {
      endDefer(this.ctx);
    }
    const result = sortKeys(this.values, entities, this.scratch, this.output, this.runs, count);
    while (result.length > count) result.pop();
    // Retain the unused buffer and recycle published for the next refresh.
    if (result === entities) this.dense = this.output;
    this.output = published;
    return result;
  }
}

const sortedViews = new WeakMap<EntityView, WeakMap<EntityComparator, SortedView[]>>();
export const keyedViews = new WeakMap<
  EntityView,
  WeakMap<Trait, WeakMap<SortKeySelector, SortedView>>
>();

/** Cached by source view, key trait and selector identity. @inline */
export function sortByView(
  base: EntityView,
  trait: Trait,
  selector: SortKeySelector
): OrderedView<any> {
  return keyedViews.get(base)?.get(trait)?.get(selector) ?? createKeyedView(base, trait, selector);
}

/** Keep first-use setup outside the repeated cache lookup's inlining budget. */
export function createKeyedView(
  base: EntityView,
  trait: Trait,
  selector: SortKeySelector
): OrderedView<any> {
  let cache = keyedViews.get(base);
  if (!cache) keyedViews.set(base, (cache = new WeakMap()));
  let views = cache.get(trait);
  if (!views) cache.set(trait, (views = new WeakMap()));
  const source = new SortedSource(base, new SortedKeys(base.ctx, trait, selector), [trait]);
  const view = new SortedView(base.ctx, source, base.binding);
  source.views.push(view);
  views.set(selector, view);
  return view;
}

/** Cached by source view, comparator identity and dependency traits. */
export function sortView(
  base: EntityView,
  compare: EntityComparator,
  traits: readonly Trait[]
): OrderedView<any> {
  let cache = sortedViews.get(base);
  if (!cache) sortedViews.set(base, (cache = new WeakMap()));
  let views = cache.get(compare);
  if (!views) cache.set(compare, (views = []));
  for (const view of views) {
    const source = view.source;
    if (
      source.traits.length === traits.length &&
      source.traits.every((trait, i) => trait === traits[i])
    )
      return view;
  }
  const view = new SortedView(base.ctx, new SortedSource(base, compare, traits), base.binding);
  view.source.views.push(view);
  views.push(view);
  return view;
}

/**
 * A view's entities as a kept sequence, in the order the view gives them. It is an ordered view
 * with nothing to sort by, so it follows the same rules: it is gathered when first asked for and
 * again when the view's entities have changed, never under a walk, and a loop that is still
 * reading the old sequence keeps it.
 */
export function sequenceView(base: EntityView): OrderedView<any> {
  const view = new SortedView(base.ctx, new SortedSource(base, null, []), base.binding);
  view.source.views.push(view);
  return view;
}

/**
 * Stably sorts the first length key/entity pairs, using distinct scratch arrays.
 * Keys must be numbers other than NaN. Returns either entity array with its sorted prefix.
 */
function sortKeys(
  keys: number[],
  entities: Entity[],
  scratchKeys: number[],
  scratchEntities: Entity[],
  runs: number[],
  length: number
): Entity[] {
  let count = 0;
  let start = 0;
  while (start < length) {
    runs[count++] = start;
    let end = start + 1;
    if (end < length && keys[end] < keys[start]) {
      while (end < length && keys[end] < keys[end - 1]) end++;
      // Strict descent keeps equal keys in their input order when a run is reversed.
      for (let left = start, right = end - 1; left < right; left++, right--) {
        const key = keys[left];
        const entity = entities[left];
        keys[left] = keys[right];
        entities[left] = entities[right];
        keys[right] = key;
        entities[right] = entity;
      }
    } else {
      while (end < length && keys[end] >= keys[end - 1]) end++;
    }

    // Short insertion runs bound the shifts before linear merging takes over.
    const limit = Math.min(start + 8, length);
    for (; end < limit; end++) {
      const key = keys[end];
      const entity = entities[end];
      let left = start;
      let right = end;
      while (left < right) {
        const middle = (left + right) >>> 1;
        if (key < keys[middle]) right = middle;
        else left = middle + 1;
      }
      for (let i = end; i > left; i--) {
        keys[i] = keys[i - 1];
        entities[i] = entities[i - 1];
      }
      keys[left] = key;
      entities[left] = entity;
    }
    start = end;
  }
  runs[count] = length;

  while (count > 1) {
    let next = 0;
    for (let run = 0; run < count; run += 2) {
      const start = runs[run];
      const middle = runs[run + 1];
      const end = run + 1 < count ? runs[run + 2] : middle;
      runs[next++] = start;
      let left = start;
      let right = middle;
      let output = start;
      if (left < middle && right < end) {
        let leftKey = keys[left];
        let rightKey = keys[right];
        while (true) {
          if (leftKey <= rightKey) {
            scratchKeys[output] = leftKey;
            scratchEntities[output++] = entities[left++];
            if (left === middle) break;
            leftKey = keys[left];
          } else {
            scratchKeys[output] = rightKey;
            scratchEntities[output++] = entities[right++];
            if (right === end) break;
            rightKey = keys[right];
          }
        }
      }
      while (left < middle) {
        scratchKeys[output] = keys[left];
        scratchEntities[output++] = entities[left++];
      }
      while (right < end) {
        scratchKeys[output] = keys[right];
        scratchEntities[output++] = entities[right++];
      }
    }
    runs[next] = length;
    count = next;
    const previousKeys = keys;
    keys = scratchKeys;
    scratchKeys = previousKeys;
    const previousEntities = entities;
    entities = scratchEntities;
    scratchEntities = previousEntities;
  }
  return entities;
}
