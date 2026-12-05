import type { Entity } from '../../src';

/**
 * The entities in one fixed order, so two sets of them can be compared. A query promises no
 * order, so a test that asks who is in one compares members.
 */
export function members(entities: Iterable<Entity>): Entity[] {
  return [...entities].sort((a, b) => a - b);
}
