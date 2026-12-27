import { $internal as internal, IsExcluded, type Entity, type World } from '@koota/core';
import { useWorld } from '../world/world-context.js';
import { isWorld } from './is-world.js';

type Target = Entity | World | undefined | null;
type Resolved = { world: World; entity: Entity };
type TargetResolver = (target: Target) => Resolved | undefined;

/**
 * Returns a function that resolves a target to the world and entity to read, or undefined when
 * nothing live is there. An entity is read through the provided world, which is captured here
 * during component initialization. A world target is read through itself.
 */
export function createTargetResolver(): TargetResolver {
  const provided = useWorld();

  return (target) => {
    if (target == null) return undefined;
    if (isWorld(target)) {
      // A destroyed world no longer has a world entity.
      const entity = target[internal].worldEntity;
      return entity === null ? undefined : { world: target, entity };
    }
    return provided.has(target) ? { world: provided, entity: target } : undefined;
  };
}

/**
 * Attach to a target. A world resolves to its world entity, which a reset replaces and which is
 * destroyed last. The loss of its marker is therefore the last event of a reset, and the target is
 * attached again once that has settled. A reset drops every hook, this one included.
 *
 * An attachment ends with the function it returns. A callback that is waiting at that moment
 * still runs, so the rebind and each hook check that they are attached before they act.
 */
export function subscribeTarget(
  resolveTarget: TargetResolver,
  target: Target,
  attach: (resolved: Resolved | undefined) => (() => void) | void,
  afterReset?: () => void
) {
  if (target == null || !isWorld(target)) return attach(resolveTarget(target));
  let subscribed = true;
  let detach: (() => void) | void;
  let stop: (() => void) | undefined;
  const bind = () => {
    const resolved = resolveTarget(target);
    detach = attach(resolved);
    stop = resolved === undefined ? undefined : target.onRemove(resolved.entity, IsExcluded, rebind);
  };
  const rebind = target.whenSettled(() => {
    if (!subscribed) return;
    detach?.();
    bind();
    afterReset?.();
  });
  bind();
  return () => {
    subscribed = false;
    stop?.();
    detach?.();
  };
}
