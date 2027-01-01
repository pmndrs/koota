import { assertsEnabled } from '../build-flags';
import { isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { createSlotPage, setPage } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { isIdentifierPair } from '../identifier/identifier';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { getRootIdentifierOwners } from '../identifier/lookup';
import { $internal } from '../internal';
import { isRelationPair } from '../relation/relation';
import { hasTargetInPages } from '../relation/target-pages';
import { getRelationSources } from '../relation/targets';
import type { Relation, RelationPair } from '../relation/types';
import { columnLength } from '../storage/schema';
import type { Table } from '../storage/types';
import { hasTraitMembership } from '../trait/membership';
import type { ConfigurableTrait, Trait } from '../trait/types';
import { beginDefer, endDefer } from '../command/buffer';
import { bindKeptParameters, isWorldProjection, selectViewBinding } from '../view/binding';
import { EntityView } from '../view/entity-view';
import {
  endEach,
  endRowWalk,
  guardWalk,
  observesWalk,
  takeIterationBuffers,
  walkDetecting,
  walkLists,
} from '../view/iteration';
import { createLookup } from '../view/lookup';
import { sequenceView, sortByView, sortView } from '../view/ordered-view';
import type {
  Callback,
  EntityComparator,
  EntitySource,
  IterationBuffers,
  Lookup,
  LookupState,
  OrderedView,
  SortKeySelector,
  TargetedView,
  ViewBinding,
  WalkGuard,
} from '../view/types';
import type { World, WorldContext } from '../world/types';
import { countArchetypes } from './archetypes';
import { addTraitsToView, destroyViewEntities, removeTraitsFromView } from './bulk';
import { ensureSelectionLayout, layoutRuns, layoutWalk, sparseLayout } from './layout';
import { createOwnQuery, isQuery, isSelectionModifier } from './query';
import {
  ensureInlineQuery,
  ensureQueryInstance,
  findInlineQuery,
  findInlineTargets,
  findTargetShape,
  readNamedTarget,
  rememberInlineQuery,
  rememberTargetQuery,
} from './registry';
import {
  countMarkedRows,
  gatherQuery,
  holdsEntity,
  readMarkedRows,
  readQueryEntities,
  stampMembership,
} from './sources';
import {
  countPassing,
  findFirstPassing,
  copyPassing,
  gatherPassing,
  gatherTargetSources,
  readTargetSources,
  takesEvery,
} from './target-sources';
import { IsExcluded } from './terms';
import { consumeTrackingBatch } from './tracking';
import { getQueryTables, readWholeTables } from './tables';
import type {
  InlineQueryNode,
  Query,
  QueryInstance,
  QueryLayout,
  QueryParameter,
  QueryView,
  TargetShape,
  TargetSite,
  TargetTerms,
  TableCache,
} from './types';

// oxlint-disable-next-line typescript/no-unsafe-declaration-merging -- Fields initialize below and traversal methods come from EntityView.prototype.
interface View extends EntityView {}

// oxlint-disable-next-line typescript/no-unsafe-declaration-merging -- View shares traversal methods through EntityView.prototype.
class View implements QueryView<any> {
  ctx: WorldContext;
  binding: ViewBinding;
  source: EntitySource;
  guard: WalkGuard;
  query: QueryInstance;
  /**
   * The view's lookup by entity, compiled with the view so that reading it is a plain load. It
   * is a function of the view's own, so a call site that reads one view sees one function. See
   * createLookup.
   */
  get: Lookup;
  lookupState: LookupState | undefined;
  /** The tables last handed out, where a call has nothing to do while they stand. */
  kept: TableCache | null;

  /** The query supplies the sequence, guards walks of it and scopes every selection. */
  constructor(ctx: WorldContext, query: QueryInstance, binding: ViewBinding) {
    this.ctx = ctx;
    this.binding = binding;
    this.source = query.exposed;
    this.guard = query;
    this.query = query;
    this.lookupState = undefined;
    this.kept = null;
    this.get = createLookup(this);
  }

  get length() {
    return this.source.length;
  }

  getRevision(): number {
    return this.query.version;
  }

  has(entity: Entity) {
    return this.query.exposed.has(entity);
  }

  sort(compare: EntityComparator, deps: readonly Trait[] = []) {
    return sortView(this, compare, deps);
  }

  sortBy<C extends Trait>(trait: C, selector: SortKeySelector<C>) {
    return sortByView(this, trait, selector as SortKeySelector);
  }

  tables() {
    // Tables stand until a row is added, moved or removed, or a trait changes its storage or its
    // schema. The revision advances with each of them.
    const kept = this.kept;
    if (kept !== null && kept.revision === this.ctx.archetypes.revision) return kept.entries;
    return getQueryTables(this.query, this.binding, this);
  }

  destroy(count: number | 'all') {
    destroyViewEntities(this, count);
  }

  add(...traits: ConfigurableTrait[]) {
    addTraitsToView(this, traits);
  }

  remove(...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]) {
    removeTraitsFromView(this, traits);
  }

  /** Views are cached per binding on the query, so selecting every frame allocates nothing. */
  select<U extends QueryParameter[]>(...params: U): QueryView<U> {
    return this.rebind(selectViewBinding(this, params));
  }

  /** The view of the same entities with another selection. */
  rebind(binding: ViewBinding): QueryView<any> {
    return ensureLiveView(this.ctx, this.query, binding);
  }
}

// Share traversal methods without a second constructor on the query allocation path.
Object.setPrototypeOf(View.prototype, EntityView.prototype);

function bindDenseWalk(buffers: IterationBuffers, binding: ViewBinding) {
  return (buffers.dense = buffers.iterators!.bind!(buffers, binding.stores));
}

function eachPaged(
  ctx: WorldContext,
  pages: QueryLayout,
  binding: ViewBinding,
  buffers: IterationBuffers,
  callback: Callback
) {
  beginDefer(ctx);
  const walk = (buffers.paged ??= buffers.iterators!.bindPages!(buffers, binding.stores));
  guardWalk(walk, ctx, callback, pages, buffers);
  endRowWalk(ctx, buffers);
}

function eachLists(
  ctx: WorldContext,
  query: QueryInstance,
  binding: ViewBinding,
  buffers: IterationBuffers,
  callback: Callback
) {
  const count = layoutWalk(query, binding, buffers);
  beginDefer(ctx);
  walkLists(ctx, binding, count, callback, buffers);
}

/** The selection of a view by a list from createOwnParameters, which inherits scope as select does. */
export function selectOwn(view: View, parameters: QueryParameter[]): QueryView<any> {
  const { ctx, binding } = view;
  return view.rebind(bindKeptParameters(ctx, binding.scope!, parameters, binding.system));
}

/**
 * Walks a view with a kernel when its selection is whole columns nobody observes, and with the
 * callback otherwise. The two do the same work. The kernel is the callback written as a loop over
 * the rows of one run, against the columns tables() hands out. The plugin hands over none when a
 * field turned out to hold something else than the code takes it for. The tests are the traits it
 * asks the entity of each row for, whose marks it gets last.
 */
export function eachColumns(
  view: View,
  callback: Callback,
  kernel: Callback | undefined,
  tests?: Trait[]
) {
  return walkKernel(view, callback, kernel, 'columns', tests);
}

/**
 * The same for a query that filters its rows, such as by the state of a machine. Its kernel takes
 * the rows that pass as words of marks.
 */
export function eachMarked(
  view: View,
  callback: Callback,
  kernel: Callback | undefined,
  tests?: Trait[]
) {
  return walkKernel(view, callback, kernel, 'marked', tests);
}

/**
 * The same for a kernel that walks other views at each row, which gets the tables of each last.
 * The callback walks where one of them has no whole tables.
 */
export function eachNested(
  view: View,
  callback: Callback,
  kernel: Callback | undefined,
  views: View[],
  tests?: Trait[]
) {
  const inner: Table[][] = [];
  for (let i = 0; i < views.length; i++) {
    const { query, binding } = views[i];
    const tables = readWholeTables(query, binding);
    if (tables === undefined) return view.each(callback);
    inner.push(tables);
  }
  return walkKernel(view, callback, kernel, 'columns', tests, inner);
}

/**
 * The same as eachMarked for a kernel that reads another entity at each row, as get does on the
 * view given. It gets the table of that view last and holds its columns outside the loop. Like
 * get, it takes the entity to be in the view. The callback walks where there is no such table and
 * in development, where get checks that it is.
 */
export function eachFollowed(
  view: View,
  callback: Callback,
  kernel: Callback | undefined,
  followed: unknown,
  fields: string[],
  tests?: Trait[]
) {
  const table = followed instanceof RowView ? readFollowedTable(followed, fields) : undefined;
  return walkKernel(view, callback, table && kernel, 'marked', tests, undefined, table);
}

/**
 * The one table a view reads by entity, when the fields of its one trait hold plain values and all
 * its entities fill that table. A choice of table at each row costs more than it saves, since V8
 * repeats every check of a column it has to choose.
 */
function readFollowedTable(view: RowView, fields: string[]): Table | undefined {
  const { query, binding } = view;
  const { projection, traits } = binding;
  if (assertsEnabled || traits.length !== 1 || projection.length !== 1) return;
  if (typeof projection[0] === 'function' || projection[0].type !== 'read') return;
  if (!fields.every((field) => columnLength(traits[0], field) === 0)) return;
  const tables = readWholeTables(query, binding);
  return tables?.length === 1 ? tables[0] : undefined;
}

function walkKernel(
  view: View,
  callback: Callback,
  kernel: Callback | undefined,
  rows: 'columns' | 'marked',
  tests: Trait[] | undefined,
  inner?: Table[][],
  followed?: Table
) {
  if (kernel !== undefined && view instanceof RowView) {
    const { ctx, binding, query } = view;
    const buffers = takeIterationBuffers(binding);
    // Each is read by its own name, since V8 is slow to read by a name that changes.
    const bound = rows === 'marked' ? buffers.marked : buffers.columns;
    const walk = bound ?? bindKernelWalk(query, binding, buffers, rows);
    if (walk !== undefined && !observesWalk(ctx, binding, buffers)) {
      const layout = binding.layout!;
      if (layout.rows !== ctx.archetypes.revision) layoutRuns(query, layout);
      beginDefer(ctx);
      const runs = layout.runs;
      if (runs !== null) {
        buffers.tests = tests;
        buffers.inner = inner;
        buffers.followed = followed;
        guardWalk(walk, ctx, kernel, runs, buffers);
      }
      endRowWalk(ctx, buffers);
      return view;
    }
    binding.walkDepth--;
  }
  return view.each(callback);
}

/** The walk is bound for a layout of whole rows and goes when the layout does. */
function bindKernelWalk(
  query: QueryInstance,
  binding: ViewBinding,
  buffers: IterationBuffers,
  rows: 'columns' | 'marked'
) {
  const bind = buffers.iterators![rows];
  if (bind === undefined || !ensureSelectionLayout(query, binding).packed) return;
  return (buffers[rows] = bind(buffers, binding.stores));
}

/**
 * The view of a query that keeps no list. Its matches are rows of its archetypes. A reader that
 * needs a sequence, such as for...of or toArray, reads the query's sequence view, which is an
 * ordered view with nothing to sort by.
 */
class RowView extends View {
  get length() {
    const query = this.query;
    const test = query.rowFilter;
    // Rows are counted without being read, by their number or by their marks.
    if (test === null) return countArchetypes(query);
    if (this.ctx.archetypes.leaving === undefined) return countMarkedRows(query);
    return gatherQuery(query).length;
  }

  /** A new list each time. The query keeps none, so a reader that wants a sequence owns it. */
  getSource(): EntitySource {
    const dense = gatherQuery(this.query);
    return { dense, length: dense.length };
  }

  // Moving between two matching tables can change order without sending an enter or exit.
  getRevision(): number {
    return stampMembership(this.query);
  }

  has(entity: Entity) {
    return holdsEntity(this.ctx, this.query, entity);
  }

  get first(): Entity | undefined {
    return runQueryFirst(this.query);
  }

  gather(into?: Entity[]): Entity[] {
    return gatherQuery(this.query, into);
  }

  /**
   * The query's entities as a kept sequence. Readers that want a sequence go through it, so a
   * loop with no change since the last one gathers nothing.
   */
  sequence(): OrderedView<any> {
    return (this.query.sequence ??= sequenceView(this));
  }

  [Symbol.iterator](): IterableIterator<Entity> {
    return this.sequence()[Symbol.iterator]();
  }

  /**
   * A list the caller owns. It asks for no kept sequence. When a loop has already made one, the
   * list is copied from it, which is cheaper than gathering the rows again.
   */
  toArray(): Entity[] {
    const sequence = this.query.sequence;
    return sequence !== null ? sequence.toArray() : gatherQuery(this.query);
  }

  forEach(callback: (entity: Entity, index: number) => void) {
    // Deferred structural edits keep both the rows and their marks stable for this walk.
    const { ctx, query } = this;
    const nodes = query.nodes!;
    beginDefer(ctx);
    try {
      if (query.rowFilter !== null) {
        readMarkedRows(query).forEach(ctx, nodes, callback);
        return;
      }
      const leaving = ctx.archetypes.leaving;
      let index = 0;
      for (let n = 0; n < nodes.length; n++) {
        const entities = nodes[n].entities;
        for (let i = 0; i < entities.length; i++) {
          const entity = entities[i];
          if (entity !== leaving) callback(entity, index++);
        }
      }
    } finally {
      endDefer(ctx);
    }
  }

  /**
   * A selection the query requires is walked as runs of rows, which is the common case. Its
   * walk is called from here, so V8 can inline it and the callback into whoever called each. A
   * selection stored by entity id alone is walked a page of ids at a time instead, once the
   * query's entities have stayed the same for two walks. Any other selection, and a walk that
   * tracks changes, goes list by list.
   */
  each(callback: Callback) {
    const { ctx, binding, query } = this;
    const buffers = takeIterationBuffers(binding);
    const layout = ensureSelectionLayout(query, binding);
    const iterators = buffers.iterators!;
    if (layout.packed && iterators.ranged && binding.untracked === ctx.trackingRevision) {
      if (iterators.bindPages !== undefined) {
        const pages = sparseLayout(query, layout);
        if (pages !== null) {
          eachPaged(ctx, pages, binding, buffers, callback);
          return this;
        }
      }
      // Most walks find the world as the last one left it, which one number says.
      if (layout.rows !== ctx.archetypes.revision) {
        layoutRuns(query, layout);
      }
      beginDefer(ctx);
      const runs = layout.runs;
      // The rows come from the runs, so the walk is handed no list. The guard ends the walk when
      // the callback throws and is the only call between here and the loop.
      if (runs !== null) {
        guardWalk(buffers.dense ?? bindDenseWalk(buffers, binding), ctx, callback, runs, buffers);
      }
      endRowWalk(ctx, buffers);
      return this;
    }
    eachLists(ctx, query, binding, buffers, callback);
    return this;
  }
}

/**
 * The view of a query that names only the world. It holds no entities, and each visits the world
 * once. A selection of entity data has no rows to walk.
 */
class WorldView extends RowView {
  each(callback: Callback) {
    const { ctx, binding } = this;
    const { projection } = binding;
    if (projection.length === 0 || !projection.every(isWorldProjection)) {
      return super.each(callback);
    }
    const buffers = takeIterationBuffers(binding);
    beginDefer(ctx);
    // The walk reads no entity for these arguments, so one step needs no list. It ends itself
    // when the callback throws.
    buffers.iterators!.each(ctx, buffers.noEntities, 1, callback, buffers, binding.stores);
    endEach(ctx, buffers);
    return this;
  }
}

/**
 * The view of one target of a target shape. Its entities are the target's sources that pass the
 * shape's query, read from the relation's list each time. A walk with a callback holds
 * structural changes back, so it reads that list in place when every source passes. Any other
 * read takes a list of the sources that pass.
 */
class TargetView extends View {
  shape: TargetShape;
  target: Entity;
  /** The round of this view's last walk. The binding is shared by the views of every target. */
  round: number;

  constructor(ctx: WorldContext, shape: TargetShape, binding: ViewBinding, target: Entity) {
    super(ctx, shape.query, binding);
    this.shape = shape;
    this.target = target;
    this.round = -1;
  }

  sources() {
    return readTargetSources(this.ctx, this.shape, this.target);
  }

  get length() {
    return countPassing(this.ctx, this.shape, this.sources());
  }

  get first(): Entity | undefined {
    return findFirstPassing(this.ctx, this.shape, this.sources());
  }

  has(entity: Entity) {
    const relation = this.shape.relation;
    const exclusive = relation.context.relation![$internal].exclusive;
    return (
      hasTargetInPages(relation.relationTargets, entity, this.target, exclusive) &&
      holdsEntity(this.ctx, this.query, entity)
    );
  }

  /**
   * Moves when a source of the target comes or goes and when a source may pass another term. A
   * target with no list of its own has no sources, whatever the query's stamp has come to.
   */
  getRevision(): number {
    const bucket = this.sources();
    return bucket.target === undefined ? -1 : bucket.revision + stampMembership(this.query);
  }

  gather(into: Entity[] = []): Entity[] {
    return gatherTargetSources(this.ctx, this.shape, this.target, into);
  }

  toArray(): Entity[] {
    return this.gather();
  }

  [Symbol.iterator](): IterableIterator<Entity> {
    return this.gather()[Symbol.iterator]();
  }

  forEach(callback: (entity: Entity, index: number) => void) {
    const { ctx, shape } = this;
    const bucket = this.sources();
    const entities = takesEvery(ctx, shape, bucket) ? bucket : this.gather();
    beginDefer(ctx);
    try {
      for (let i = 0; i < entities.length; i++) callback(entities[i], i);
    } finally {
      endDefer(ctx);
    }
  }

  each(callback: Callback) {
    const { ctx, shape, binding } = this;
    const bucket = this.sources();
    if (bucket.length === 0) return this;
    const buffers = takeIterationBuffers(binding);
    buffers.stepped = this;
    // The sources that pass are gathered into a list of the walk's buffers, which a walk of one
    // list of entities leaves unused.
    const entities = takesEvery(ctx, shape, bucket)
      ? bucket
      : gatherPassing(ctx, shape, bucket, (buffers.lists[0] ??= []) as Entity[]);
    beginDefer(ctx);
    if (binding.untracked === ctx.trackingRevision) {
      // The untracked walk ends itself when the callback throws.
      buffers.iterators!.each(ctx, entities, entities.length, callback, buffers, binding.stores);
      endEach(ctx, buffers);
    } else {
      walkDetecting(ctx, binding, entities, entities.length, callback, buffers);
    }
    return this;
  }

  tables(): never {
    throw new Error('Koota: tables() requires whole tables. Use each() when only some rows match.');
  }

  /** A selection keeps one view for each target. Another entity on a target's id gets a new one. */
  rebind(binding: ViewBinding): QueryView<any> {
    const { ctx, shape, target } = this;
    return ensureTargetView(ctx, shape, binding, target);
  }
}

export function ensureTargetView(
  ctx: WorldContext,
  shape: TargetShape,
  binding: ViewBinding,
  target: Entity
): QueryView<any> & { round: number } {
  const id = getEntityId(target);
  const pages = (binding.targetViews ??= []);
  const page = pages[id >>> 10] ?? setPage(pages, id >>> 10, createSlotPage<TargetedView>());
  let view = page[id & 1023];
  if (view === undefined || view.target !== target) {
    view = page[id & 1023] = new TargetView(ctx, shape, binding, target);
  }
  return view as unknown as QueryView<any> & { round: number };
}

/** A target shape is one query for every target. The target is read from the terms given. */
function runTargetView(
  ctx: WorldContext,
  shape: TargetShape,
  params: QueryParameter[],
  target: Entity
): QueryView<any> {
  return ensureTargetView(ctx, shape, bindKeptParameters(ctx, shape, params, ctx.system), target);
}

function findFirstOfTarget(ctx: WorldContext, shape: TargetShape, target: Entity) {
  return findFirstPassing(ctx, shape, readTargetSources(ctx, shape, target));
}

/** Creates the view a query exposes for a binding. Live views follow the exposed set on each run. */
function ensureLiveView<T extends QueryParameter[]>(
  ctx: WorldContext,
  query: QueryInstance,
  binding: ViewBinding
): QueryView<T> {
  binding.view ??= query.listed ? new View(ctx, query, binding) : createRowView(ctx, query, binding);
  return binding.view as unknown as QueryView<T>;
}

function createRowView(ctx: WorldContext, query: QueryInstance, binding: ViewBinding): RowView {
  return query.ofWorld ? new WorldView(ctx, query, binding) : new RowView(ctx, query, binding);
}

function runQueryInstance<T extends QueryParameter[]>(
  ctx: WorldContext,
  query: QueryInstance,
  params: T
): QueryView<T> {
  if (query.isTracking) consumeTrackingBatch(query);
  return ensureLiveView(ctx, query, bindKeptParameters(ctx, query, params, ctx.system));
}

function runQueryFirst(query: QueryInstance): Entity | undefined {
  // Reading one entity still consumes the entire tracking batch.
  if (query.isTracking) consumeTrackingBatch(query);
  const nodes = query.nodes;
  // Rows give up their first entity without being gathered, by their order or by their marks.
  if (nodes !== null) {
    if (query.rowFilter !== null) return readMarkedRows(query).first(query.ctx, nodes);
    const leaving = query.ctx.archetypes.leaving;
    for (let i = 0; i < nodes.length; i++) {
      const entities = nodes[i].entities;
      const len = entities.length;
      if (len === 0) continue;
      const first = entities[0];
      if (first !== leaving) return first;
      if (len > 1) return entities[1];
    }
    return undefined;
  }
  const { dense, length } = readQueryEntities(query);
  return length !== 0 ? dense[0] : undefined;
}

/** Run a reusable query with its declared projection order. */
export function runQuery<T extends QueryParameter[]>(
  ctx: WorldContext,
  query: Query<T>
): QueryView<T> {
  const instance = ctx.queryInstances[query.id] ?? ensureQueryInstance(ctx, query);
  return runQueryInstance(ctx, instance, query.parameters);
}

/** Inline and compiled queries share the live view for their membership and projection. */
function runInlineQuery(ctx: WorldContext, params: QueryParameter[]) {
  const node = findInlineQuery(ctx, params);
  if (node === null || node.query === null) return runInlineTargetQuery(ctx, node, params);
  return runQueryInstance(ctx, node.query, node.params!);
}

/**
 * Terms that end at no query of their own most often name a relation target. A target shape is
 * one query for every target, which is read from the terms given. Kept apart from what comes
 * after so that a caller can take it in whole.
 */
function runInlineTargetQuery(
  ctx: WorldContext,
  node: InlineQueryNode | null,
  params: QueryParameter[]
): QueryView<any> {
  if (node !== null && node.shape !== null) {
    return runTargetView(ctx, node.shape, node.params!, readNamedTarget(node, params));
  }
  return runInlineQuerySlow(ctx, node, params);
}

/** Terms that name targets with a query for each, and terms that are run for the first time. */
function runInlineQuerySlow(
  ctx: WorldContext,
  node: InlineQueryNode | null,
  params: QueryParameter[]
): QueryView<any> {
  if (node !== null) {
    const kept = findInlineTargets(node, params);
    if (kept !== null) return runQueryInstance(ctx, kept.query!, kept.params!);
  }
  const shaped = findTargetShape(ctx, params);
  if (shaped !== null) return runInlineTargetQuery(ctx, shaped, params);
  const query = ensureInlineQuery(ctx, params);
  rememberInlineQuery(ctx, params, query);
  return runQueryInstance(ctx, query, params);
}

/**
 * A query walked or asked for its tables at one place in the code. The place keeps the view of
 * the world and the system that ran it last, which stays the same for both. The batch of a
 * tracking query is taken on every run, so its view is found again.
 */
export function createSiteQuery(...parameters: QueryParameter[]) {
  const query = createOwnQuery(...parameters);
  let root: InlineQueryNode | null = null;
  let system: ViewBinding['system'] = null;
  let kept: View;
  return (world: World) => {
    const ctx = world[$internal];
    if (ctx !== undefined && root === ctx.inlineQueries && system === ctx.system) return kept;
    const view = world.query(query) as unknown as View;
    if (ctx !== undefined && !view.query.isTracking) {
      root = ctx.inlineQueries;
      system = ctx.system;
      kept = view;
    }
    return view;
  };
}

export function query(this: World, ...args: any[]) {
  const ctx = this[$internal];
  if (args.length === 1 && isQuery(args[0])) return runQuery(ctx, args[0]);
  return runInlineQuery(ctx, args);
}

export function queryFirst(this: World, ...args: [Query<QueryParameter[]>] | QueryParameter[]) {
  const ctx = this[$internal];
  if (args.length === 1) {
    const arg = args[0];
    if (isQuery(arg)) return runQueryFirst(ensureQueryInstance(ctx, arg));
    if (isRelationPair(arg) && typeof arg.target === 'number') {
      return getFirstRelationSource(ctx, arg.relation as Relation<Trait>, arg.target);
    }
  }

  const node = findInlineQuery(ctx, args as QueryParameter[]);
  if (node !== null && node.query !== null) return runQueryFirst(node.query);

  return queryFirstSlow(ctx, node, args as QueryParameter[]);
}

/** Finds the query of terms the Vite plugin compiled by the relation target they are given. */
export function findTargetQuery(ctx: WorldContext, terms: TargetTerms, target: Entity) {
  const site = ctx.inlineQueries.next?.get(terms);
  return site === undefined || site.shape !== null ? site : site.next?.get(target);
}

/**
 * Terms of a target shape are kept once at their place in the code, for every target. Any other
 * are kept under each target. A shape and its binding stay as they are for a world and a system,
 * so the site keeps the pair it found last and a run by the same two only finds the view.
 */
export function runTargetQuery(
  ctx: WorldContext,
  terms: TargetTerms,
  target: Entity,
  site: TargetSite
) {
  if (site.root === ctx.inlineQueries && site.system === ctx.system) {
    return ensureTargetView(ctx, site.shape!, site.binding!, target);
  }
  const node = findTargetQuery(ctx, terms, target) ?? rememberTargetQuery(ctx, terms, target);
  if (node.shape === null) return runQueryInstance(ctx, node.query!, node.params!);
  const binding = bindKeptParameters(ctx, node.shape, node.params!, ctx.system);
  site.root = ctx.inlineQueries;
  site.system = ctx.system;
  site.shape = node.shape;
  site.binding = binding;
  return ensureTargetView(ctx, node.shape, binding, target);
}

/**
 * Lists the entities of a target for a loop at a place in the code that uses the query for nothing
 * else, so no view is made or looked for. The list holds still. It is no public API.
 */
export function createTargetList(terms: TargetTerms) {
  const site: TargetSite = { root: null, system: null, shape: null, binding: null };
  return (world: World, target: Entity): readonly Entity[] => {
    const ctx = typeof target === 'number' ? world[$internal] : undefined;
    if (ctx === undefined) return [...world.query(...terms(target))];
    if (site.root !== ctx.inlineQueries || site.system !== ctx.system) {
      return runTargetQuery(ctx, terms, target, site).toArray();
    }
    const shape = site.shape!;
    const bucket = readTargetSources(ctx, shape, target);
    return bucket.length === 0 ? bucket : copyPassing(ctx, shape, bucket);
  };
}

/** The relation is given when the pair is the only term, which needs no query of its own. */
export function runTargetQueryFirst(
  ctx: WorldContext,
  terms: TargetTerms,
  target: Entity,
  relation: Relation<Trait> | undefined
) {
  if (relation !== undefined) return getFirstRelationSource(ctx, relation, target);
  const node = findTargetQuery(ctx, terms, target) ?? rememberTargetQuery(ctx, terms, target);
  if (node.shape !== null) return findFirstOfTarget(ctx, node.shape, target);
  return runQueryFirst(node.query!);
}

/**
 * The code the Vite plugin puts in place of world.query(...) and world.queryFirst(...) when one
 * term is a pair whose target is only known as the code runs. Each world finds the query of a
 * site by its target alone, so no pair is made and no other term is looked up. It is no public
 * API.
 *
 * The terms are what the code names, in order. The object that had the query method takes them
 * itself when it is no world or the target is no entity. Every build looks a query up this way,
 * so development runs the code production does.
 */
export function createTargetQuery(terms: TargetTerms, first: boolean, alone?: Relation<Trait>) {
  if (first) {
    return (world: World, target: Entity) => {
      const ctx = typeof target === 'number' ? world[$internal] : undefined;
      if (ctx === undefined) return world.queryFirst(...terms(target));
      return runTargetQueryFirst(ctx, terms, target, alone);
    };
  }
  const site: TargetSite = { root: null, system: null, shape: null, binding: null };
  return (world: World, target: Entity) => {
    const ctx = typeof target === 'number' ? world[$internal] : undefined;
    if (ctx === undefined) return world.query(...terms(target));
    return runTargetQuery(ctx, terms, target, site);
  };
}

/**
 * Terms that name a relation target, identifier lookup and first-time inline query registration
 * kept out of queryFirst's hot path.
 */
function queryFirstSlow(
  ctx: WorldContext,
  node: InlineQueryNode | null,
  params: QueryParameter[]
): Entity | undefined {
  if (node !== null) {
    if (node.shape !== null) {
      return findFirstOfTarget(ctx, node.shape, readNamedTarget(node, params));
    }
    const kept = findInlineTargets(node, params);
    if (kept !== null) return runQueryFirst(kept.query!);
  }
  const identified = findIdentifiedEntity(ctx, params);
  if (identified !== null) return identified;

  const shaped = findTargetShape(ctx, params);
  if (shaped !== null) {
    return findFirstOfTarget(ctx, shaped.shape!, readNamedTarget(shaped, params));
  }
  const query = ensureInlineQuery(ctx, params);
  rememberInlineQuery(ctx, params, query);
  return runQueryFirst(query);
}

/**
 * An entity is a match, undefined is a known miss, and null delegates to the query engine.
 * Keys stored with one owner combined with trait or identifier presence use this path.
 */
export function findIdentifiedEntity(
  ctx: WorldContext,
  params: QueryParameter[]
): Entity | undefined | null {
  let entity: Entity | undefined;
  let matches = true;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (typeof param === 'function' || isSelectionModifier(param)) continue;
    if (!isIdentifierPair(param) || param.identifier[$internal].scope !== undefined) return null;
    const owner = getRootIdentifierOwners(ctx, param);
    if (typeof owner === 'object') return null;
    // Inspect every term even after a miss so tracking modifiers still initialize their query.
    if (owner === undefined || (entity !== undefined && entity !== owner)) matches = false;
    entity = owner;
  }
  if (!matches) return;
  if (entity === undefined) return null;
  if (hasTraitMembership(ctx, entity, IsExcluded)) return;
  let held = false;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (typeof param !== 'function') continue;
    // Identifiers share their backing trait's id, which is all the membership check needs.
    if (!hasTraitMembership(ctx, entity, param as Trait)) return;
    held = true;
  }
  // Keys alone can name an entity whose command has not applied, which matches nothing yet.
  return held || isEntityAlive(ctx.entityIndex, entity) ? entity : undefined;
}

/** A one-off first match can stop at the first visible source in the query's seed order. */
export function getFirstRelationSource(ctx: WorldContext, relation: Relation<Trait>, target: Entity) {
  const bucket = getRelationSources(ctx, relation, target);
  for (let i = 0; i < bucket.length; i++) {
    if (!hasTraitMembership(ctx, bucket[i], IsExcluded)) return bucket[i];
  }
}
