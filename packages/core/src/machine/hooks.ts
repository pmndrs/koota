import { assertsEnabled } from '../build-flags';
import { listeners } from '../hook/hook';
import { assertEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { flagTarget } from '../relation/targets';
import { registerTrait } from '../trait/registry';
import type { WorldContext } from '../world/types';
import type { Machine, TransitionSubscriber } from './types';

/** Backs onTransition. Reports transitions of one entity, or of every entity with the machine. */
export function subscribeTransition(
  ctx: WorldContext,
  machine: Machine,
  callback: TransitionSubscriber,
  entity?: Entity
): () => void {
  const instance = ctx.traitInstances[machine.id] ?? registerTrait(ctx, machine);
  const data = instance.machine!;
  let subscriptions = data.subscribers;
  if (entity !== undefined) {
    if (assertsEnabled) assertEntityAllocated(ctx, entity);
    subscriptions = data.byEntity.get(entity)!;
    if (subscriptions === undefined) data.byEntity.set(entity, (subscriptions = new Map()));
    ctx.entitySubscribedInstances.add(instance);
    flagTarget(ctx, getEntityId(entity), 8);
  }
  const version = subscriptions.get(callback) ?? ++data.subscriptionVersion;
  subscriptions.set(callback, version);
  // A subscriber of one entity leaves the machine as quiet as it was. See isMachineQuiet.
  if (entity === undefined) listeners.revision++;
  return () => {
    if (subscriptions.get(callback) !== version) return;
    subscriptions.delete(callback);
    if (entity === undefined) listeners.revision++;
    else if (subscriptions.size === 0 && data.byEntity.get(entity) === subscriptions) {
      data.byEntity.delete(entity);
    }
  };
}
