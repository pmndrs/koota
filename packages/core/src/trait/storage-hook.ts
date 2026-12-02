import type { Entity } from '../entity/types';
import type { ConfigurableTrait, Trait } from './types';

/** The whole add and the whole remove of one plain trait, written for one storage. */
export type EntityOps = {
  attach: (entity: Entity, config: ConfigurableTrait) => void;
  detach: (entity: Entity, trait: Trait) => void;
};

/**
 * What the trait definition needs from code that reaches into every domain: the add and remove of
 * a trait for each storage. They install themselves here when they load, so the definition
 * imports neither.
 */
export const storageHook: {
  table: EntityOps | null;
  entity: EntityOps | null;
} = { table: null, entity: null };
