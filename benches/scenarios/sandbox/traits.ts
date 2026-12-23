import { machine, relation, trait } from 'koota';

type Vec3 = { x: number; y: number; z: number };
const vec3 = (): Vec3 => ({ x: 0, y: 0, z: 0 });

// Vectors are objects, as in an app that uses a renderer's math
/** The clock of the app, which lives on the world. */
export const Time = trait({ delta: 1 / 60 });

export const Position = trait(vec3);
export const Velocity = trait(vec3);
export const Rotation = trait(() => ({ x: 0, y: 0, z: 0, w: 1 }));
export const BoxCollider = trait({ size: () => ({ x: 1, y: 1, z: 1 }) });
export const PlaneCollider = trait({ normal: () => ({ x: 0, y: 1, z: 0 }) });
export const IsGrounded = trait();

export const Block = trait();
export const Terrain = trait();
export const BlockKind = trait({ kind: 'dirt' });
export const BlockDamage = trait({ hits: 0, hitsToBreak: 3 });
export const Reveal = trait({ delay: 0, elapsed: 0, duration: 24 });

export const Player = trait();
export const Pig = trait();
export const Rideable = trait({ seat: () => ({ x: 0, y: 0.75, z: 0.3 }) });
export const Wander = trait({
  heading: () => ({ x: 0, y: 0 }),
  timer: 0,
  blocked: 0,
  minRest: 1,
  maxRest: 4,
  minWalk: 1,
  maxWalk: 3,
  speed: 0.25,
});
export const CharacterController = trait({
  maxSpeed: 5,
  acceleration: 50,
  friction: 70,
  gravity: -24,
  jumpSpeed: 8,
  turnSpeed: 10,
});
export const Input = trait({ x: 0, y: 0, jump: false, mount: false });
export const IsIdle = trait();
export const IsWalking = trait();
export const IsAirborne = trait();
export const IsRiding = trait();
export const Locomotion = machine({
  states: { idle: IsIdle, walking: IsWalking, airborne: IsAirborne, riding: IsRiding },
  initial: IsIdle,
});

export const Item = trait({ kind: 'hammer' });
export const Camera = trait();
export const IsFirstPerson = trait();

export const CarriedBy = relation({ exclusive: true });
export const HeldBy = relation({ exclusive: true });
export const Mining = relation({ exclusive: true });
export const Rides = relation({ exclusive: true });
export const Follows = relation({ exclusive: true });

/** The object a front end draws an entity with. */
export const Ref = trait(() => ({ position: vec3(), rotation: { x: 0, y: 0, z: 0, w: 1 } }));
