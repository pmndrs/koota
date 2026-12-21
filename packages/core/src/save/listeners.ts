import { syncTraitQuiet } from '../archetype/graph';
import { runDeferred } from '../command/buffer';
import { isSettledListener } from '../command/settled';
import { isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { createHook, listeners } from '../hook/hook';
import type { Hook } from '../hook/types';
import { $internal } from '../internal';
import type { MachineInstance } from '../machine/types';
import { adoptQuerySubscriptions } from '../query/hooks';
import { ensureInlineQuery } from '../query/registry';
import type { QueryParameter, QuerySubscriptions } from '../query/types';
import { isRelationPair } from '../relation/relation';
import { ensureTraitInstance } from '../trait/registry';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';

/**
 * Listeners are code. A load replaces what the world holds and leaves them attached, in the
 * places they had. They are taken off the world while it is emptied and filled, so they hear
 * nothing of either, and put back on the instances the load made. They are then told what the
 * load changed between the world they knew and the one loaded.
 */
export type HeldListeners = {
  /** The entities that were alive, by id. A listener on one entity stays if that entity is back. */
  alive: Map<number, Entity>;
  traits: {
    trait: Trait;
    hooks: [add: Hook, remove: Hook, change: Hook];
    filters: TraitInstance['relationFilterHooks'];
    machine: MachineInstance | undefined;
  }[];
  queries: {
    parameters: QueryParameter[];
    added: QuerySubscriptions | null;
    removed: QuerySubscriptions | null;
  }[];
  spawn: ((entity: Entity) => void)[];
  destroy: ((entity: Entity) => void)[];
  registered: ((trait: Trait) => void)[];
};

function hasCallbacks(subs: QuerySubscriptions | null): subs is QuerySubscriptions {
  return subs !== null && subs.size !== 0;
}

/** Takes every listener off the world, so emptying and filling it tells nobody. */
export function holdListeners(ctx: WorldContext): HeldListeners {
  const index = ctx.entityIndex;
  const alive = new Map<number, Entity>();
  for (let i = 0; i < index.aliveCount; i++) alive.set(getEntityId(index.dense[i]), index.dense[i]);
  const held: HeldListeners = {
    alive,
    traits: [],
    queries: [],
    spawn: [...ctx.entitySpawnSubscriptions],
    destroy: [...ctx.entityDestroySubscriptions],
    registered: [...ctx.traitRegisteredSubscriptions],
  };
  for (const trait of ctx.traits) {
    const instance = ctx.traitInstances[trait.id]!;
    const { addHook, removeHook, changeHook, relationFilterHooks: filters, machine } = instance;
    const heard =
      addHook.count !== 0 ||
      removeHook.count !== 0 ||
      changeHook.count !== 0 ||
      filters !== null ||
      (machine !== undefined && (machine.subscribers.size !== 0 || machine.byEntity.size !== 0));
    if (!heard) continue;
    held.traits.push({ trait, hooks: [addHook, removeHook, changeHook], filters, machine });
    instance.addHook = createHook();
    instance.removeHook = createHook();
    instance.changeHook = createHook();
    instance.relationFilterHooks = null;
    if (machine !== undefined) {
      instance.machine = { ...machine, subscribers: new Map(), byEntity: new Map() };
    }
  }
  for (const query of ctx.queriesHashMap.values()) {
    const { addSubscriptions: added, removeSubscriptions: removed } = query;
    if (!hasCallbacks(added) && !hasCallbacks(removed)) continue;
    held.queries.push({
      parameters: query.parameters,
      added: hasCallbacks(added) ? added : null,
      removed: hasCallbacks(removed) ? removed : null,
    });
    query.addSubscriptions = query.removeSubscriptions = null;
  }
  ctx.entitySpawnSubscriptions.clear();
  ctx.entityDestroySubscriptions.clear();
  ctx.traitRegisteredSubscriptions.clear();
  ctx.entitySubscribedInstances.clear();
  listeners.revision++;
  return held;
}

/** Keeps the listeners on one entity only where the same entity is alive again. */
function keepEntityListeners(ctx: WorldContext, held: HeldListeners, hook: Hook): boolean {
  if (hook.entityCount === 0) return false;
  let kept = 0;
  for (let p = 0; p < hook.byEntity.length; p++) {
    const page = hook.byEntity[p];
    if (page === undefined) continue;
    for (let o = 0; o < page.length; o++) {
      if (page[o] === undefined) continue;
      const entity = held.alive.get((p << 10) | o);
      if (entity !== undefined && isEntityAlive(ctx.entityIndex, entity)) kept++;
      else page[o] = undefined;
    }
  }
  hook.count += kept - hook.entityCount;
  hook.entityCount = kept;
  return kept !== 0;
}

/** Whether a query names an entity that the loaded world does not hold. */
function namesDeadTarget(ctx: WorldContext, parameters: QueryParameter[]): boolean {
  return parameters.some(
    (term) =>
      isRelationPair(term) &&
      typeof term.target === 'number' &&
      !isEntityAlive(ctx.entityIndex, term.target)
  );
}

/**
 * Puts the listeners back on the loaded world, then lets the load tell them what it removed
 * while a listener on an entity that is gone can still hear it. A callback wrapped by whenSettled
 * reads the world again by design, so each is called once.
 */
export function restoreListeners(ctx: WorldContext, held: HeldListeners, reportRemoved: () => void) {
  const settled: (() => void)[] = [];
  const note = (callback: unknown) => {
    if (isSettledListener(callback as object)) settled.push(callback as () => void);
  };
  const noteHook = (hook: Hook) => {
    for (const callback of hook.all) note(callback);
    for (const page of hook.byEntity) {
      if (page === undefined) continue;
      for (const slot of page) {
        if (typeof slot === 'function') note(slot);
        else if (slot !== undefined) for (const callback of slot) note(callback);
      }
    }
  };

  for (const { trait, hooks, filters, machine } of held.traits) {
    const instance = ensureTraitInstance(ctx, trait);
    const context = trait[$internal];
    if (context.machine !== undefined) ensureTraitInstance(ctx, context.machine.trait);
    [instance.addHook, instance.removeHook, instance.changeHook] = hooks;
    if (filters !== null) instance.relationFilterHooks = filters;
    if (machine !== undefined && instance.machine !== undefined) {
      instance.machine.subscribers = machine.subscribers;
      instance.machine.byEntity = machine.byEntity;
      instance.machine.subscriptionVersion = machine.subscriptionVersion;
    }
  }
  for (const { parameters, added, removed } of held.queries) {
    if (namesDeadTarget(ctx, parameters)) continue;
    const query = ensureInlineQuery(ctx, parameters);
    if (added !== null) adoptQuerySubscriptions(query, true, added);
    if (removed !== null) adoptQuerySubscriptions(query, false, removed);
    for (const subs of [added, removed])
      if (subs !== null) for (const callback of subs.keys()) note(callback);
  }
  for (const callback of held.spawn) ctx.entitySpawnSubscriptions.add(callback);
  for (const callback of held.destroy) ctx.entityDestroySubscriptions.add(callback);
  for (const callback of held.registered) ctx.traitRegisteredSubscriptions.add(callback);
  listeners.revision++;
  reportRemoved();

  for (const { trait, hooks, filters, machine } of held.traits) {
    const instance = ensureTraitInstance(ctx, trait);
    let scoped = false;
    for (const hook of hooks) {
      if (keepEntityListeners(ctx, held, hook)) scoped = true;
      noteHook(hook);
    }
    if (filters !== null) {
      for (const filter of filters.values()) {
        if (keepEntityListeners(ctx, held, filter.added)) scoped = true;
        if (keepEntityListeners(ctx, held, filter.removed)) scoped = true;
      }
    }
    if (machine !== undefined && instance.machine !== undefined) {
      for (const entity of machine.byEntity.keys()) {
        if (isEntityAlive(ctx.entityIndex, entity)) scoped = true;
        else machine.byEntity.delete(entity);
      }
      for (const callback of machine.subscribers.keys()) note(callback);
    }
    if (scoped) ctx.entitySubscribedInstances.add(instance);
    syncTraitQuiet(instance);
  }
  ctx.trackingRevision++;
  listeners.revision++;

  // Inside a scope each wrapped callback is queued once for the world, however many listeners it has.
  if (settled.length !== 0) {
    runDeferred(ctx, () => {
      for (const callback of settled) callback();
    });
  }
}
