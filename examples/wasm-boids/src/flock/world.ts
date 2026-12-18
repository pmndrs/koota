import { createWorld } from 'koota';
import { Config, Time } from './traits';

export const world = createWorld();
world.add(Time, Config);
