import { createWorld } from 'koota';
import { Time } from './traits.rs';

export const world = createWorld();
world.add(Time);
