import { createActions, type Entity } from 'koota';
import { vec3, type Const, type Vec3 } from 'math';
import { random } from 'math/random';
import { AutoRotate, Movement, Transform } from '../motion/traits';
import { Avoidance, IsEnemy, Targeting } from './traits';

export const enemyActions = createActions((world) => ({
  spawn: ({ position = [0, 0, 0], target }: { position?: Const<Vec3>; target?: Entity } = {}) => {
    const enemy = world.spawn(
      IsEnemy,
      Avoidance,
      AutoRotate,
      Movement({ thrust: 0.5, damping: 0.98, maxSpeed: random.float(Math.random, 5, 10) }),
      Transform({ position: vec3.clone(position) })
    );
    if (target !== undefined) enemy.add(Targeting(target));
    return enemy;
  },
}));
