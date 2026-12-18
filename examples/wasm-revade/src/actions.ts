import { createActions, type TraitRecord } from 'koota';
import { Input, IsEnemy, IsPlayer, Movement, Transform } from './traits';

type TransformValue = TraitRecord<typeof Transform>;

// Enemies, bullets and explosions are spawned by the Rust systems.
export const actions = createActions((world) => ({
  spawnPlayer: (transform?: Partial<TransformValue>) => {
    return world.spawn(IsPlayer, Movement, Input, Transform(transform ?? {}));
  },
  destroyAllEnemies: () => {
    world.query(IsEnemy).forEach((enemy) => {
      enemy.destroy();
    });
  },
}));
