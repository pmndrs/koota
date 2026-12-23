import { relation, trait } from 'koota';

/** The clock of the app, which lives on the world. */
export const Time = trait({ delta: 1 / 60 });

export const Transform = trait({
  position: [0, 0, 0] as const,
  quaternion: [0, 0, 0, 1] as const,
});
export const Movement = trait({
  velocity: [0, 0, 0] as const,
  force: [0, 0, 0] as const,
  thrust: 1,
  maxSpeed: 10,
  damping: 0.9,
});
export const AutoRotate = trait({ speed: 1, angle: 0 });

export const IsPlayer = trait();
export const Gun = trait({ cooldown: 0 });
export const Shield = trait({ duration: 16, age: 0 });
export const IsShieldVisible = trait();

export const IsEnemy = trait();
export const Avoidance = trait({ range: 1.5 });
export const Targeting = relation({ exclusive: true });

/** The mark is the enemy a bullet will meet, or -1 for a miss. */
export const Bullet = trait({ speed: 1, direction: [0, 1, 0] as const, age: 0, mark: -1 });
export const FiredBy = relation({ exclusive: true, autoDestroy: 'orphan' });

export const IsDying = trait();
export const Explosion = trait({ duration: 30, age: 0, count: 12 });

/** The object a front end draws an entity with. */
export const SceneObject = trait(() => ({ x: 0, y: 0, z: 0, spin: 0 }));
