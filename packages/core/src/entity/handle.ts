import type { Entity } from './types';

const ENTITY_ID_BITS = 24;
const GENERATION_BITS = 8;

export const ENTITY_ID_MASK = (1 << ENTITY_ID_BITS) - 1; // 0xFFFFFF
export const GENERATION_MASK = (1 << GENERATION_BITS) - 1; // 0xFF
export const GENERATION_SHIFT = ENTITY_ID_BITS;

const PAGE_BITS = 10;
export const PAGE_SIZE = 1 << PAGE_BITS; // 1024
/** One page less than the bits can name. Its ids are never handed out, so -1 is never a handle. */
export const MAX_PAGES = (1 << (ENTITY_ID_BITS - PAGE_BITS)) - 1; // 16383

export /* @inline @pure */ function packEntity(generation: number, entityId: number): Entity {
  return (((generation & GENERATION_MASK) << GENERATION_SHIFT) |
    (entityId & ENTITY_ID_MASK)) as Entity;
}

export function unpackEntity(entity: Entity) {
  return {
    generation: entity >>> GENERATION_SHIFT,
    entityId: entity & ENTITY_ID_MASK,
  };
}

export const getEntityId = /* @inline @pure */ (entity: Entity) => entity & ENTITY_ID_MASK;

export const getEntityGeneration = /* @inline @pure */ (entity: Entity) =>
  entity >>> GENERATION_SHIFT;
