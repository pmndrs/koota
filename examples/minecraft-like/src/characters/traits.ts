import { machine, trait } from 'koota';
export const CharacterController = trait({
  maxSpeed: 5,
  acceleration: 50,
  friction: 70,
  gravity: -24,
  jumpSpeed: 8,
  turnSpeed: 10,
});
// `mount` asks to climb on or off and is cleared by the tick that handles it.
export const Input = trait({ x: 0, y: 0, jump: false, mount: false });

export const IsIdle = trait();
export const IsWalking = trait();
export const IsAirborne = trait();
export const IsRiding = trait();
export const Locomotion = machine({
  states: { idle: IsIdle, walking: IsWalking, airborne: IsAirborne, riding: IsRiding },
  initial: IsIdle,
});
