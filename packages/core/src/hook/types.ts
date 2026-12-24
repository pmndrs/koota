import type { Entity } from '../entity/types';

export type Subscriber<T extends string | number = Entity> = (entity: Entity, target?: T) => void;

/** A slot holds one subscriber directly and only becomes a Set on the second subscriber. */
export type Slot = Subscriber<any> | Set<Subscriber<any>>;

/**
 * The subscribers of one hook. World subscribers fire for every entity. Entity subscribers are
 * paged by entity id and fire for one entity, so dispatch does not scale with the number of
 * subscribed entities. count sums both tiers so the hot paths test one field before dispatching,
 * and entityCount lets dispatch and destroy skip the page lookup when no entity is registered.
 * only is the world subscriber when there is exactly one, which dispatch calls without going
 * through the set. Should that call change who subscribes, the set serves the others.
 */
export type Hook = {
  all: Set<Subscriber<any>>;
  only: Subscriber<any> | null;
  byEntity: ((Slot | undefined)[] | undefined)[];
  count: number;
  entityCount: number;
};
