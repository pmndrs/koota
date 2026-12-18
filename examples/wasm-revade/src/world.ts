import { createWorld } from 'koota';
import { EnemySpawner, Keyboard, Rng, Shooting, Time } from './traits';

export const world = createWorld();
world.add(Time, Keyboard, EnemySpawner, Rng, Shooting);
