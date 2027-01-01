import type { Entity, Relation, Trait, World } from '@koota/core';
import { createTargetResolver, subscribeTarget } from '../utils/get-target-entity.js';
import { type MaybeGetter, resolve } from '../utils/resolve.js';

export function useTarget<T extends Trait>(
  target: () => Entity | World | undefined | null,
  relation: MaybeGetter<Relation<T>>
): { readonly current: Entity | undefined } {
  const resolveTarget = createTargetResolver();
  const initial = resolveTarget(target());
  let value = $state.raw<Entity | undefined>(
    initial && initial.world.targetFor(initial.entity, resolve(relation))
  );

  $effect(() => {
    const subject = target();
    const resolvedRelation = resolve(relation);
    return subscribeTarget(resolveTarget, subject, (resolved) => {
      if (resolved === undefined) {
        value = undefined;
        return;
      }

      const { world, entity } = resolved;
      let attached = true;
      const update = () => {
        if (!attached) return;
        value = world.has(entity) ? world.targetFor(entity, resolvedRelation) : undefined;
      };
      const refresh = world.whenSettled(update);
      const onChange = world.onChange(entity, resolvedRelation, refresh);
      const onRemove = world.onRemove(entity, resolvedRelation, refresh);
      update();
      return () => {
        attached = false;
        onChange();
        onRemove();
      };
    });
  });

  return {
    get current() {
      return value;
    },
  };
}
