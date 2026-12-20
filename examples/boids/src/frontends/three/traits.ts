import { required, trait } from 'koota';
import type { createScene } from './scene';

export const ThreeScene = trait(required<ReturnType<typeof createScene>>());
