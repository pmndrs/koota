import { relation, trait, type Entity } from 'koota';

export const IsEnemy = trait();
export const Targeting = relation({ exclusive: true });
export const Avoidance = trait({ range: 1.5, neighbors: () => [] as Entity[] });
export const EnemySpawner = trait({ interval: 1, accumulatedTime: 0, max: 50 });
