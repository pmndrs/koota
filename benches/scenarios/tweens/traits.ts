import { trait } from 'koota';

// What an element holds for life
export const Position = trait({ x: 0, y: 0 });
export const Size = trait({ w: 8, h: 4 });
export const Opacity = trait({ value: 1 });
export const Rotation = trait({ angle: 0 });
export const Color = trait({ r: 1, g: 1, b: 1 });
export const Depth = trait({ z: 0 });

// A tween holds its step and the frames it has left.
export const Slide = trait({ dx: 0, dy: 0, left: 0 });
export const Fade = trait({ step: 0, left: 0 });
export const Grow = trait({ dw: 0, dh: 0, left: 0 });
export const Spin = trait({ step: 0, left: 0 });
export const tweens = [Slide, Fade, Grow, Spin] as const;
