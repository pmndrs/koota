import type { Entity } from '../entity/types';
import type { ConfigurableTrait, Trait } from './types';

/** The whole add and the whole remove of one plain trait, written for one storage. */
export type EntityOps = {
  attach: (entity: Entity, config: ConfigurableTrait) => void;
  detach: (entity: Entity, trait: Trait) => void;
};

/**
 * What the trait definition needs from code that reaches into every domain: the add and remove of
 * a trait for each storage, and the step that compiles a trait's access again for a new storage.
 * They install themselves here when they load, so the definition imports none of them.
 */
export const storageHook: {
  table: EntityOps | null;
  entity: EntityOps | null;
  access: ((trait: Trait) => void) | null;
} = { table: null, entity: null, access: null };
