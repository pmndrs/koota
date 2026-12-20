import { trait } from 'koota';
import { SpatialHashMap } from './spatial-hash';

export const SpatialIndex = trait(() => new SpatialHashMap(50));
