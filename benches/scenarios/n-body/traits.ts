import { trait } from 'koota';

export const Position = trait({ x: 0, y: 0 });
export const Acceleration = trait({ x: 0, y: 0 });

export const Bodies = trait([{ x: 0, y: 0, ax: 0, ay: 0 }]);
