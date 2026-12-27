import { type Entity, Index, R, Self, type Trait, type World } from '@koota/core';
import { Timing } from './traits';

/** The number of the row that each node or link has in its buffers. */
export function readRows(world: World, trait: Trait): Map<Entity, number> {
  const rows = new Map<Entity, number>();
  world
    .query(R(Timing), trait)
    .select(Self, Index)
    .each((entity, index) => rows.set(entity, index));
  return rows;
}
