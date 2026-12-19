import { Not, R, Self, system } from 'koota';
import { Quaternion, Vector3 } from 'three';
import { Camera, Follows, IsFirstPerson } from '../camera/traits';
import { IsGrounded, Velocity } from '../physics/traits';
import { Time } from '../time/traits';
import { Rotation } from '../transform';
import {
  CharacterController,
  Input,
  IsIdle,
  IsWalking,
  IsAirborne,
  IsRiding,
  Locomotion,
} from './traits';
const UP = new Vector3(0, 1, 0);
const targetRotation = new Quaternion();

export const updateCharacterController = system((world) => {
  const { delta } = world.get(Time)!;

  world
    .query(R(CharacterController, Input), Rotation, Velocity, Self)
    .each((controller, input, rotation, velocity, entity) => {
      const hasInput = input.x !== 0 || input.y !== 0;
      const targetX = input.x * controller.maxSpeed;
      const targetZ = -input.y * controller.maxSpeed;
      const changeX = targetX - velocity.x;
      const changeZ = targetZ - velocity.z;
      const changeLength = Math.hypot(changeX, changeZ);
      let isGrounded = entity.has(IsGrounded);
      const rate = hasInput ? controller.acceleration : isGrounded ? controller.friction : 0;
      const maxChange = rate * delta;
      const usesFirstPersonCamera =
        world.queryFirst(Camera, IsFirstPerson, Follows(entity)) !== undefined;

      if (hasInput && !usesFirstPersonCamera) {
        const targetYaw = Math.atan2(-input.x, input.y);
        targetRotation.setFromAxisAngle(UP, targetYaw);
        const turnAlpha = 1 - Math.exp(-controller.turnSpeed * delta);
        rotation.slerp(targetRotation, turnAlpha);
      }

      if (changeLength <= maxChange) {
        velocity.x = targetX;
        velocity.z = targetZ;
      } else if (changeLength > 0) {
        const scale = maxChange / changeLength;
        velocity.x += changeX * scale;
        velocity.z += changeZ * scale;
      }

      if (isGrounded && input.jump) {
        velocity.y = controller.jumpSpeed;
        isGrounded = false;
        entity.remove(IsGrounded);
      }

      if (!isGrounded) velocity.y += controller.gravity * delta;
    });
});
export const updateCharacterState = system((world) => {
  world.query(Locomotion, R(Velocity), Not(IsRiding), Self).each((velocity, entity) => {
    const state = !entity.has(IsGrounded)
      ? IsAirborne
      : Math.hypot(velocity.x, velocity.z) > 0.1
        ? IsWalking
        : IsIdle;
    if (!entity.has(state)) Locomotion.enter(entity, state);
  });
});
