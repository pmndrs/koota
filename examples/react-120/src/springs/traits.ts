import { trait } from 'koota';

export const Scale = trait({ value: 1 });
export const ScaleSpring = trait({
  target: 1,
  velocity: 0,
  stiffness: 200,
  damping: 0.7,
});
