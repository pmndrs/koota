import { trait } from 'koota';

export const Position = trait({ x: 0, y: 0 });
export const Velocity = trait({ x: 0, y: 0 });
/** An object, as a mesh of a renderer is. */
export const Transform = trait(() => ({ x: 0.5, y: 0.5, scale: 1.5 }));
