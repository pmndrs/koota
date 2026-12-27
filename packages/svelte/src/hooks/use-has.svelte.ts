import {
  type Entity,
  type Identifier,
  type IdentifierPair,
  type RelationPair,
  type Trait,
  type World,
} from '@koota/core';
import { createTargetResolver, subscribeTarget } from '../utils/get-target-entity.js';
import { type MaybeGetter, resolve } from '../utils/resolve.js';

export function useHas(
  target: () => Entity | World | undefined | null,
  trait: MaybeGetter<Trait | RelationPair | Identifier | IdentifierPair>
): { readonly current: boolean } {
  const resolveTarget = createTargetResolver();
  const initial = resolveTarget(target());
  let value = $state(
    initial === undefined ? false : initial.world.has(initial.entity, resolve(trait))
  );

  $effect(() => {
    const subject = target();
    const resolvedTrait = resolve(trait);
    return subscribeTarget(resolveTarget, subject, (resolved) => {
      if (resolved === undefined) {
        value = false;
        return;
      }

      const { world, entity } = resolved;
      let attached = true;
      const refresh = world.whenSettled(() => {
        if (attached) value = world.has(entity) && world.has(entity, resolvedTrait);
      });
      // The hook overloads take no union. Core resolves every input and filters exact terms by key.
      const onAdd = world.onAdd(entity, resolvedTrait as Trait, refresh);
      const onRemove = world.onRemove(entity, resolvedTrait as Trait, refresh);
      value = world.has(entity, resolvedTrait);
      return () => {
        attached = false;
        onAdd();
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
