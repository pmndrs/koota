import { trait } from 'koota';
import { quat, vec3 } from 'math';

export const Transform = trait({
  position: vec3.create(),
  quaternion: quat.create(),
});

// Thrust, force and damping are tuned as amounts per 60th of a second.
export const Movement = trait({
  velocity: vec3.create(),
  force: vec3.create(),
  thrust: 1,
  maxSpeed: 10,
  damping: 0.9,
});

export const AutoRotate = trait({ speed: 1, angle: 0 });
