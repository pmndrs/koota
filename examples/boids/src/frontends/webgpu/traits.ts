import { required, trait } from 'koota';
import type { createRenderer } from './renderer';

export const WebGPURenderer = trait(required<Awaited<ReturnType<typeof createRenderer>>>());
