import { trait } from 'koota';

export const Position = trait({ x: 0, y: 0 });
// Steps are a half and a quarter so the columns hold floats, as an app's do. They add without
// rounding in any walk order.
export const Velocity = trait({ x: 0.5, y: 0.25 });
export const Age = trait({ frames: 0 });
/** Heat comes and goes on a live particle. */
export const Heat = trait({ value: 0 });

// What a heavy particle carries and no walk reads
export const Size = trait({ value: 1 });
export const Color = trait({ r: 1, g: 1, b: 1, a: 1 });
export const Flutter = trait({ phase: 0, sway: 0, drag: 0 });
export const Shimmer = trait({ phase: 0, speed: 0, base: 1, r: 1, g: 1, b: 1 });
