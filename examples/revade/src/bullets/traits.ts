import { relation, trait } from 'koota';
import { vec3 } from 'math';

export const Bullet = trait({ speed: 60, direction: vec3.create(), lifetime: 2, age: 0 });
export const FiredBy = relation({ exclusive: true, autoDestroy: 'orphan' });
