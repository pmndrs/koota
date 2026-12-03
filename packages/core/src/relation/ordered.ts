import { runCommand } from '../command/buffer';
import { isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { createSchemaAccessors } from '../storage/accessors';
import { emit, notifyChanged } from '../trait/hooks';
import { queueAddEvent, trackAddQuery } from '../trait/add-batch';
import { hasTraitMembership } from '../trait/membership';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import { createTraitDefinition } from '../trait/trait';
import type { Trait, TraitInstance } from '../trait/types';
import { ensureViewBinding } from '../view/binding';
import { ListView, OrderedSource } from '../view/ordered-view';
import type { EntityComparator, MutableOrderedView } from '../view/types';
import type { WorldContext } from '../world/types';
import { addRelationPair, removeRelationPair } from './pairs';
import { $orderedTargetsTrait } from './relation';
import { getRelationSources } from './targets';
import type { OrderedRelation, Relation, RelationPair } from './types';

export function ordered<T extends Trait>(relation: Relation<T>): OrderedRelation<T> {
  const schema = (): MutableOrderedView<[]> => {
    throw new Error('Koota: Add an ordered trait to an entity to create its view.');
  };
  const defaults = createSchemaAccessors(schema, 'aos');
  const orderedTrait = createTraitDefinition(schema, 'trait', {
    ...defaults,
    add: (ctx, index, store, value) => {
      if (value !== undefined) throw new Error('Koota: Ordered traits create their own views.');
      const entity = ctx.entityIndex.dense[ctx.entityIndex.sparse[index]];
      const entities = getRelationSources(ctx, relation, entity).slice();
      defaults.add(
        ctx,
        index,
        store,
        new RelationView(ctx, entity, relation, orderedTrait, entities)
      );
    },
    set: (ctx, index, store, value) => {
      if (value !== defaults.get(ctx, index, store)) {
        throw new Error('Koota: Mutate the ordered view instead of replacing it.');
      }
      return false;
    },
    remove: (ctx, index, store) => {
      (defaults.get(ctx, index, store) as RelationView).active = false;
    },
  }) as unknown as OrderedRelation<T>;

  orderedTrait[$internal].onRegister = registerOrdered;
  Object.defineProperty(orderedTrait, $orderedTargetsTrait, { value: { relation } });
  return orderedTrait;
}

export /* @pure */ function isOrderedTrait(trait: Trait | RelationPair): trait is OrderedRelation {
  return $orderedTargetsTrait in trait;
}

function registerOrdered(ctx: WorldContext, orderedInstance: TraitInstance): void {
  const data = orderedInstance as TraitInstance<OrderedRelation>;
  const relation = data.trait[$orderedTargetsTrait].relation;
  const backing = ensureTraitInstance(ctx, relation[$internal].trait);
  (backing.orderedTraits ??= []).push(data);
}

/** Keep every ordered projection current before queries or subscribers can read either parent. */
export function updateOrderedViews(
  ctx: WorldContext,
  traits: TraitInstance<OrderedRelation>[],
  child: Entity,
  removed: Entity | readonly Entity[] | undefined,
  added: Entity | undefined,
  changed?: RelationView[]
) {
  if (typeof removed === 'number') {
    changed = updateOrderedParent(ctx, traits, child, removed, false, changed);
  } else if (removed) {
    for (let i = 0; i < removed.length; i++) {
      changed = updateOrderedParent(ctx, traits, child, removed[i], false, changed);
    }
  }
  if (added !== undefined) changed = updateOrderedParent(ctx, traits, child, added, true, changed);
  return changed;
}

function updateOrderedParent(
  ctx: WorldContext,
  traits: TraitInstance<OrderedRelation>[],
  child: Entity,
  parent: Entity,
  adding: boolean,
  changed: RelationView[] | undefined
) {
  const eid = getEntityId(parent);
  for (let i = 0; i < traits.length; i++) {
    const data = traits[i];
    if (!(data.masks[eid >>> 10][(eid & 1023) << 2] & data.bitflag)) continue;
    if (!adding && !isEntityAlive(ctx.entityIndex, parent)) continue;
    const view = data.trait[$internal].get(ctx, eid, data.store) as RelationView;
    if (adding) view.appendFromRelation(child);
    else if (!view.source.drop(child)) continue;
    if (ctx.adding === child) queueOrderedChange(ctx, child, view, data);
    else if (
      ctx.subscribedQueryCount ||
      data.trackingQueries.length ||
      data.changeSubscriptions.count
    ) {
      (changed ??= []).push(view);
    } else data.version++;
  }
  return changed;
}

/** An ordered projection publishes one write for all edge changes in a command. */
function queueOrderedChange(
  ctx: WorldContext,
  child: Entity,
  view: RelationView,
  data: TraitInstance
) {
  data.version++;
  if (view.pendingChange) return;
  view.pendingChange = true;
  const batch = ctx.addBatch!;
  const { parent } = view;
  for (const query of data.trackingQueries) {
    if (query.changedMasks[data.generationId] & data.bitflag) {
      trackAddQuery(
        batch,
        query,
        'change',
        data.generationId,
        data.bitflag,
        parent === child ? undefined : parent
      );
    }
  }
  queueAddEvent(batch, () => {
    view.pendingChange = false;
    emit(data.changeSubscriptions, parent);
  });
}

/** A standalone relation write publishes after its queries settle. */
export function publishOrderedChanges(views: RelationView[]) {
  for (const view of views) view.changed();
}

/**
 * Every edit is a command and applies under a scope. It decides membership when it applies and a
 * detached view applies nothing.
 */
function applyAdd(ctx: WorldContext, entity: Entity, view: RelationView) {
  if (view.isAttached()) addRelationPair(ctx, entity, view.relation(view.parent));
}

function applyRemove(ctx: WorldContext, entity: Entity, view: RelationView) {
  if (view.isAttached() && view.has(entity)) {
    removeRelationPair(ctx, entity, view.relation(view.parent));
  }
}

function applyInsert(ctx: WorldContext, entity: Entity, view: RelationView, index: number) {
  if (!view.isAttached()) return;
  if (view.has(entity)) return applyMove(ctx, entity, view, index);
  view.inserting = entity;
  view.insertIndex = index;
  try {
    addRelationPair(ctx, entity, view.relation(view.parent));
  } finally {
    view.inserting = undefined;
  }
}

function applyClear(ctx: WorldContext, _parent: Entity, view: RelationView) {
  if (!view.isAttached()) return;
  const entities = view.getSource().dense;
  if (entities.length === 0) return;
  const pair = view.relation(view.parent);
  view.source.dense = [];
  view.source.readers = 0;
  for (const entity of entities) removeRelationPair(ctx, entity, pair);
  view.changed();
}

function applyMove(_ctx: WorldContext, entity: Entity, view: RelationView, index: number) {
  if (!view.isAttached()) return;
  const from = view.indexOf(entity);
  if (from === -1) throw new Error('Koota: Entity is not in the ordered view.');
  index = Math.trunc(index) || 0;
  index = index < 0 ? Math.max(0, view.length + index) : Math.min(index, view.length - 1);
  if (from === index) return;
  const entities = view.source.write();
  if (from < index) entities.copyWithin(from, from + 1, index + 1);
  else entities.copyWithin(index + 1, index, from);
  entities[index] = entity;
  view.changed();
}

function applySort(
  _ctx: WorldContext,
  _parent: Entity,
  view: RelationView,
  compare: EntityComparator
) {
  if (!view.isAttached()) return;
  view.source.write().sort(compare);
  view.changed();
}

function applyReverse(_ctx: WorldContext, _parent: Entity, view: RelationView) {
  if (!view.isAttached()) return;
  view.source.write().reverse();
  view.changed();
}

/** Membership edits update relation pairs. Reordering only changes the owned sequence. */
class RelationView extends ListView implements MutableOrderedView<any> {
  parent: Entity;
  relation: Relation;
  trait: Trait;
  active = true;
  pendingChange = false;
  inserting: Entity | undefined = undefined;
  insertIndex = 0;

  constructor(
    ctx: WorldContext,
    parent: Entity,
    relation: Relation,
    trait: Trait,
    entities: Entity[]
  ) {
    super(ctx, new OrderedSource(entities), ensureViewBinding(ctx, null, []));
    this.parent = parent;
    this.relation = relation;
    this.trait = trait;
  }

  has(entity: Entity) {
    return this.getSource().dense.includes(entity);
  }

  indexOf(entity: Entity) {
    return this.getSource().dense.indexOf(entity);
  }

  add(entity: Entity): this {
    this.assertActive();
    this.assertAlive(entity);
    runCommand(this.ctx, applyAdd, entity, this, undefined);
    return this;
  }

  insert(entity: Entity, index: number): this {
    this.assertActive();
    this.assertAlive(entity);
    runCommand(this.ctx, applyInsert, entity, this, index);
    return this;
  }

  /** Reports current membership even when the removal is queued after an unseen addition. */
  remove(entity: Entity): boolean {
    this.assertActive();
    const present = this.has(entity);
    runCommand(this.ctx, applyRemove, entity, this, undefined);
    return present;
  }

  clear(): void {
    this.assertActive();
    runCommand(this.ctx, applyClear, this.parent, this, undefined);
  }

  moveTo(entity: Entity, index: number): this {
    this.assertActive();
    runCommand(this.ctx, applyMove, entity, this, index);
    return this;
  }

  sort(compare: EntityComparator): this {
    this.assertActive();
    runCommand(this.ctx, applySort, this.parent, this, compare);
    return this;
  }

  reverse(): this {
    this.assertActive();
    runCommand(this.ctx, applyReverse, this.parent, this, undefined);
    return this;
  }

  /** The relation sync found this view on its live parent, so it is attached. */
  appendFromRelation(entity: Entity): void {
    const entities = this.source.write();
    if (this.inserting === entity) entities.splice(this.insertIndex, 0, entity);
    else entities.push(entity);
  }

  isAttached() {
    const { ctx, parent, trait } = this;
    if (
      !this.active ||
      !isEntityAlive(ctx.entityIndex, parent) ||
      !hasTraitMembership(ctx, parent, trait)
    ) {
      return false;
    }
    const store = getTraitInstance(ctx.traitInstances, trait)!.store;
    return trait[$internal].get(ctx, getEntityId(parent), store) === this;
  }

  assertActive() {
    if (!this.isAttached()) {
      throw new Error('Koota: The ordered view is no longer attached to its owner.');
    }
  }

  assertAlive(entity: Entity) {
    if (!isEntityAlive(this.ctx.entityIndex, entity)) {
      throw new Error('Koota: Ordered views require live entities in the same world.');
    }
  }

  changed() {
    if (this.isAttached()) notifyChanged(this.ctx, this.parent, this.trait);
  }
}
