import { trait } from 'koota';

// Only the grabbed entity carries the pointer and its offset from the center.
export const Dragging = trait({ x: 0, y: 0, offsetX: 0, offsetY: 0 });
