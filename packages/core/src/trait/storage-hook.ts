import type { Entity } from '../entity/types';
import type { ConfigurableTrait, Trait } from './types';

/** The whole add and the whole remove of one plain trait, written for one storage. */
export type EntityOps = {
  attach: ((entity: Entity, config: ConfigurableTrait) => void) | undefined;
  detach: ((entity: Entity, trait: Trait) => void) | undefined;
};

/**
 * What the trait definition needs from code that reaches into every domain: the add and remove of
 * a trait for each storage, and the step that compiles a trait's access again for a new storage.
 * They install themselves here when they load, so the definition imports none of them. The add
 * and the remove load apart, so each fills its own half.
 */
export const storageHook: {
  table: EntityOps;
  entity: EntityOps;
  access: ((trait: Trait) => void) | null;
} = {
  table: { attach: undefined, detach: undefined },
  entity: { attach: undefined, detach: undefined },
  access: null,
};
