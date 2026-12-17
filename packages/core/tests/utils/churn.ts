import type { ConfigurableTrait, Entity, Trait } from '../../src';

/** Adds and removes traits often enough that automatic storage moves them out of the tables. */
export function churn(entity: Entity, ...traits: Extract<ConfigurableTrait, Trait>[]) {
  for (let i = 0; i < 150_000; i++) {
    entity.add(...traits);
    entity.remove(...traits);
  }
}
