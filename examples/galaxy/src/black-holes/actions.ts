import { createActions, type Entity } from 'koota';
import { Gas } from '../gas/traits';
import { SEED_MASS } from './config';
import { BlackHole } from './traits';

export const blackHoleActions = createActions(() => ({
  seed(entity: Entity) {
    entity.remove(Gas);
    entity.add(BlackHole({ mass: SEED_MASS }));
  },
}));
