import { required, trait } from 'koota';
import type { createScene } from './scene';

export const PixiScene = trait(required<ReturnType<typeof createScene>>());
