import { required, trait } from 'koota';
import type { Object3D } from 'three';

/** The Three object a view draws an entity with. A system copies Transform into it. */
export const Ref = trait(required<Object3D>());
