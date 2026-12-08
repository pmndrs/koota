import { createActions, type Entity } from 'koota';
import { ScaleSpring } from './traits';

export const springActions = createActions((world) => ({
  impulse: (entity: Entity, strength: number) => {
    const velocity = world.get(entity, ScaleSpring)?.velocity ?? 0;
    world.upsert(entity, ScaleSpring, { velocity: velocity + strength });
  },
}));
