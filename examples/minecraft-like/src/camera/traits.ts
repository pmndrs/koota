import { Spherical, Vector3 } from 'three';
import { relation, trait } from 'koota';

export const Camera = trait();

export const Follows = relation({ exclusive: true });
export const IsFirstPerson = trait();
export const IsThirdPerson = trait();

export const FirstPersonController = trait({
  offset: () => new Vector3(0, 0.75, 0),
  yaw: 0,
  pitch: 0,
  rotateSpeed: 1,
});

export const OrbitController = trait({
  // Offset from the target.
  spherical: () => new Spherical(4, Math.PI / 3, 0),
  target: () => new Vector3(),
  // Angular and log-radius velocity.
  velocity: () => new Spherical(0, 0, 0),
  rotateSpeed: 1,
  zoomSpeed: 1,
  // E-folds per second.
  damping: 8,
  minDistance: 2,
  maxDistance: 4,
});
