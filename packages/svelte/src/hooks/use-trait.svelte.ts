import {
  isOrderedTrait,
  type Entity,
  type Identifier,
  type IdentifierKey,
  type OrderedTrait,
  type RelationPair,
  type Trait,
  type TraitRecord,
  type World,
} from '@koota/core';
import { untrack } from 'svelte';
import { createTargetResolver, subscribeTarget } from '../utils/get-target-entity.js';
import { getOrderedSnapshot } from '../utils/ordered-snapshot.js';
import { type MaybeGetter, resolve } from '../utils/resolve.js';

type TraitSnapshot<T extends Trait> =
  (T extends OrderedTrait ? readonly Entity[] : TraitRecord<T>) | undefined;

export function useTrait<K extends IdentifierKey>(
  target: () => Entity | World | undefined | null,
  identifier: MaybeGetter<Identifier<K>>
): { readonly current: K | undefined };
export function useTrait<T extends Trait>(
  target: () => Entity | World | undefined | null,
  trait: T
): { readonly current: TraitSnapshot<T> };
export function useTrait<T extends Trait>(
  target: () => Entity | World | undefined | null,
  trait: MaybeGetter<T | RelationPair<T>>
): { readonly current: TraitSnapshot<T> };
export function useTrait(
  target: () => Entity | World | undefined | null,
  trait: MaybeGetter<Trait | RelationPair | Identifier>
) {
  const resolveTarget = createTargetResolver();
  const binding = $derived.by(() => {
    const subject = target();
    if (subject == null) return;
    // Core reads and observes an identifier as it does the trait behind it, whose value is the key.
    const input = resolve(trait) as Trait | RelationPair;
    const ordered = isOrderedTrait(input);
    const read = (resolved: ReturnType<typeof resolveTarget>) => {
      const record =
        resolved && resolved.world.has(resolved.entity)
          ? resolved.world.get(resolved.entity, input)
          : undefined;
      return ordered ? getOrderedSnapshot(record) : record;
    };
    return { subject, input, ordered, read, value: read(resolveTarget(subject)) };
  });
  // In-place AoS writes need a notification even when the record is the same object.
  let version = $state(0);

  $effect(() => {
    const current = binding;
    if (!current) return;
    return subscribeTarget(resolveTarget, current.subject, (resolved) => {
      let attached = true;
      const update = () => {
        if (!attached) return;
        const next = current.read(resolved);
        if (current.ordered && next === current.value) return;
        current.value = next;
        untrack(() => version++);
      };
      if (resolved === undefined) {
        update();
        return;
      }
      const { world, entity } = resolved;
      const refresh = world.whenSettled(update);
      const onChange = world.onChange(entity, current.input, refresh);
      const onRemove = world.onRemove(entity, current.input, refresh);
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
      void version;
      return binding?.value;
    },
  };
}
