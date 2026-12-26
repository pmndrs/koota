import { assertsEnabled } from '../build-flags';
import { holdNotify, holdReconcile, notifyWrite } from '../command/batch';
import type { WriteBatch } from '../command/types';
import { getEntityId, PAGE_SIZE } from '../entity/handle';
import { setPage } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { emit } from '../hook/hook';
import { $internal } from '../internal';
import { reconcileBatchedMachine, reconcileMachine } from '../query/reconciliation';
import { notifyTraitAdded } from '../trait/hooks';
import { swapTraitMembership } from '../archetype/move';
import { hasTraitMembership } from '../trait/membership';
import { ensureTraitInstance, registerTrait } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { MachineContext, MachineInstance } from './types';

/** The immediate transition. Inside a defer scope the log holds it until the scope ends. */
export function applyEnter(
  ctx: WorldContext,
  entity: Entity,
  machine: MachineContext,
  state: Trait | [Trait, unknown]
) {
  const target = Array.isArray(state) ? state[0] : state;
  const value = Array.isArray(state) ? state[1] : undefined;
  changeMachine(ctx, entity, machine, target, value, true, undefined);
}

export function getCurrentState(
  ctx: WorldContext,
  entity: Entity,
  machine: MachineContext
): Trait | undefined {
  for (const member of machine.members) {
    if (hasTraitMembership(ctx, entity, member)) return member;
  }
}

/** A revision belongs to one entity so a callback may safely transition other entities. */
export function getMachineRevision(ctx: WorldContext, state: Trait, eid: number): number {
  return (
    ctx.traitInstances[state[$internal].machine!.trait.id]?.machine?.revisions[eid >>> 10]?.[
      eid & 1023
    ] ?? 0
  );
}

/**
 * Explicit members override a bare machine in the same argument list. Part of a multi-trait add,
 * the transition takes that batch and leaves its later phases to it.
 */
export function addMachineTrait(
  ctx: WorldContext,
  entity: Entity,
  member: Trait,
  params: unknown,
  configs: readonly ConfigurableTrait[],
  batch: WriteBatch | undefined
) {
  const machine = member[$internal].machine!;
  const selected = selectMachineState(machine, configs);
  if (member === machine.trait) {
    if (selected === undefined && hasTraitMembership(ctx, entity, member)) return;
    member = Array.isArray(selected) ? selected[0] : (selected ?? machine.initial);
    params = Array.isArray(selected) ? selected[1] : undefined;
  }
  changeMachine(ctx, entity, machine, member, params, false, batch);
}

export function selectMachineState(machine: MachineContext, configs: readonly ConfigurableTrait[]) {
  let selected: Trait | [Trait, unknown] | undefined;
  for (const config of configs) {
    const candidate = Array.isArray(config) ? config[0] : config;
    if (
      typeof candidate !== 'function' ||
      candidate[$internal].machine !== machine ||
      candidate === machine.trait
    )
      continue;
    if (selected !== undefined && (Array.isArray(selected) ? selected[0] : selected) !== candidate) {
      throw new Error('Koota: [MACHINE_MULTIPLE_STATES] Add one state per machine.');
    }
    selected ??= config as Trait | [Trait, unknown];
  }
  return selected;
}

/**
 * The notify phase of leaving the machine. Tells the subscribers of the current state and of the
 * machine while both are still held. Only the machine itself can be removed, so a state tells no one.
 */
export function emitMachineRemoval(ctx: WorldContext, entity: Entity, member: Trait) {
  const machine = member[$internal].machine!;
  if (member !== machine.trait) return;
  const state = getCurrentState(ctx, entity, machine);
  if (state === undefined) return;
  const instances = ctx.traitInstances;
  emit(instances[state.id]!.removeHook, entity);
  emit(instances[member.id]!.removeHook, entity);
}

/**
 * Leave the machine. The caller has told the subscribers of the state and of the machine. Part
 * of a removal of several traits, the leave takes that batch and leaves its later phases to it.
 */
export function removeMachineTrait(
  ctx: WorldContext,
  entity: Entity,
  member: Trait,
  batch: WriteBatch | undefined
) {
  const machine = member[$internal].machine!;
  if (member !== machine.trait) {
    throw new Error('Koota: [MACHINE_STATE_REQUIRED] Enter another state or remove the machine.');
  }
  changeMachine(ctx, entity, machine, undefined, undefined, false, batch);
}

/** Destroy knows the active state. Release both traits and hold the transition until queries exit. */
export function removeDyingState(ctx: WorldContext, entity: Entity, state: TraitInstance) {
  const marker = ctx.traitInstances[state.trait[$internal].machine!.trait.id]!;
  const data = marker.machine!;
  const eid = getEntityId(entity);
  if (data.subscribers.size !== 0 || data.byEntity.has(entity)) {
    const previous = state.trait[$internal].get(ctx, eid, state.store);
    holdNotify(
      ctx.writeBatch,
      notifyTransition,
      data,
      data.subscriptionVersion,
      state.trait,
      undefined,
      previous
    );
  }
  leaveMachine(entity, state, marker, eid);
  advanceMachineRevision(data, eid);
}

function leaveMachine(entity: Entity, state: TraitInstance, marker: TraitInstance, eid: number) {
  state.trait[$internal].remove(eid, state.store);
  swapTraitMembership(entity, state, undefined, undefined, marker);
}

/** Write the new state, reconcile its queries, then notify the trait hooks and the transition. */
function changeMachine(
  ctx: WorldContext,
  entity: Entity,
  machine: MachineContext,
  to: Trait | undefined,
  value: unknown,
  reenter: boolean,
  batch: WriteBatch | undefined
) {
  const from = getCurrentState(ctx, entity, machine);
  if (!reenter && from === to) return;
  if (
    from !== undefined &&
    to !== undefined &&
    machine.transitions !== undefined &&
    !machine.transitions.get(from)?.has(to)
  ) {
    if (assertsEnabled) {
      throw new Error('Koota: [MACHINE_ILLEGAL_TRANSITION] The transition is not in the table.');
    }
    return;
  }
  let marker = ctx.traitInstances[machine.trait.id];
  const version = marker === undefined ? 0 : marker.machine!.subscriptionVersion;
  if (marker === undefined) marker = registerTrait(ctx, machine.trait);
  const after = to === undefined ? undefined : ensureTraitInstance(ctx, to);
  const before = from === undefined ? undefined : ctx.traitInstances[from.id]!;
  const data = marker.machine!;
  const subscribed = version !== 0 && (data.subscribers.size !== 0 || data.byEntity.has(entity));
  const previous =
    subscribed && before
      ? before.trait[$internal].get(ctx, getEntityId(entity), before.store)
      : undefined;
  if (before && after) switchMachineState(ctx, entity, machine, before, after, value, data, batch);
  else {
    if (after) after.trait[$internal].add(ctx, getEntityId(entity), after.store, value);
    changeMachinePresence(ctx, entity, before, after, marker, batch);
  }
  if (subscribed) {
    notifyWrite(ctx, entity, batch, notifyTransition, data, version, from, to, previous);
  }
}

/** Switch between registered states. The machine itself stays present. */
function switchMachineState(
  ctx: WorldContext,
  entity: Entity,
  machine: MachineContext,
  before: TraitInstance,
  after: TraitInstance,
  value: unknown,
  data: MachineInstance,
  batch: WriteBatch | undefined
) {
  const eid = getEntityId(entity);
  let prepared: unknown;
  if (before === after) prepared = machine.initializers.get(after.trait)!(value);
  else after.trait[$internal].add(ctx, eid, after.store, value);
  // Removal hooks see the old state. No membership or query changes have happened yet.
  emit(before.removeHook, entity);
  before.trait[$internal].remove(eid, before.store);
  if (before === after) after.trait[$internal].set(ctx, eid, after.store, prepared);
  swapTraitMembership(entity, before, after, undefined, undefined);
  advanceMachineRevision(data, eid);
  reconcileTransition(ctx, entity, batch, before, after, undefined);
  notifyTraitAdded(entity, batch, after, undefined);
}

/**
 * The reconcile phase of a transition. Part of a batch, it waits, and the traits it gave and took
 * are told to the queries without a list along with the rest of the batch.
 */
function reconcileTransition(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch | undefined,
  before: TraitInstance | undefined,
  after: TraitInstance | undefined,
  marker: TraitInstance | undefined
) {
  if (batch === undefined) {
    reconcileMachine(ctx, entity, before, after, marker);
    return;
  }
  if (before !== undefined) batch.flipped[batch.flippedCount++] = before;
  if (after !== undefined) batch.flipped[batch.flippedCount++] = after;
  if (marker !== undefined) batch.flipped[batch.flippedCount++] = marker;
  holdReconcile(batch, reconcileBatchedMachine, before, after, marker);
}

function advanceMachineRevision(data: MachineInstance, eid: number) {
  const revisions = data.revisions[eid >>> 10] ?? openMachineRevisions(data, eid >>> 10);
  revisions[eid & 1023]++;
}

function openMachineRevisions(data: MachineInstance, pageId: number): Int32Array {
  return setPage(data.revisions, pageId, new Int32Array(PAGE_SIZE));
}

/** Makes the record of the first state while the entity is reserved. */
export function prepareInitialState(
  ctx: WorldContext,
  entity: Entity,
  state: TraitInstance,
  value: unknown
) {
  state.context.add(ctx, getEntityId(entity), state.store, value);
}

/* The state record was initialized while the entity was reserved. */
export function commitInitialState(
  ctx: WorldContext,
  entity: Entity,
  after: TraitInstance,
  batch: WriteBatch
) {
  const marker = ctx.traitInstances[after.trait[$internal].machine!.trait.id]!;
  const data = marker.machine!;
  // Nobody is told of a first state that has no query or subscriber.
  if (after.quiet && marker.quiet) {
    const eid = getEntityId(entity);
    swapTraitMembership(entity, undefined, after, marker, undefined);
    advanceMachineRevision(data, eid);
  } else changeMachinePresence(ctx, entity, undefined, after, marker, batch);
  if (data.subscribers.size !== 0 || data.byEntity.has(entity)) {
    notifyWrite(
      ctx,
      entity,
      batch,
      notifyTransition,
      data,
      data.subscriptionVersion,
      undefined,
      after.trait,
      undefined
    );
  }
}

/** Entering the first state and leaving the last also change marker membership. */
function changeMachinePresence(
  ctx: WorldContext,
  entity: Entity,
  before: TraitInstance | undefined,
  after: TraitInstance | undefined,
  marker: TraitInstance,
  batch: WriteBatch | undefined
) {
  const data = marker.machine!;
  const eid = getEntityId(entity);
  if (after) {
    swapTraitMembership(entity, undefined, after, marker, undefined);
  } else if (before) {
    leaveMachine(entity, before, marker, eid);
  }
  advanceMachineRevision(data, eid);
  reconcileTransition(ctx, entity, batch, before, after, marker);
  if (after) {
    notifyTraitAdded(entity, batch, after, undefined);
    notifyTraitAdded(entity, batch, marker, undefined);
  }
}

function notifyTransition(
  _ctx: WorldContext,
  entity: Entity,
  data: MachineInstance,
  subscriptionVersion: number,
  from: Trait | undefined,
  to: Trait | undefined,
  previous: unknown
) {
  // Registration numbers exclude late listeners without copying the subscriber lists.
  for (const callback of data.subscribers.keys()) {
    if (data.subscribers.get(callback)! <= subscriptionVersion) callback(entity, from, to, previous);
  }
  const subscribers = data.byEntity.get(entity);
  if (subscribers)
    for (const callback of subscribers.keys()) {
      if (subscribers.get(callback)! <= subscriptionVersion) callback(entity, from, to, previous);
    }
}
