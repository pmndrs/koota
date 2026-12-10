import type { World } from 'koota';
import {
  applyFirstPerson,
  applyOrbit,
  moveOrbit,
  updateFirstPersonController,
  updateFollowTarget,
  updateOrbitController,
} from './camera/systems';
import { updateCharacterController, updateCharacterState } from './characters/systems';
import { resetLook } from './input/systems';
import { updateToolSwing } from './items/systems';
import { moveEntity, resolveBoxCollisions, resolveBoxPlaneCollisions } from './physics/systems';
import { updateWanderInput } from './pigs/systems';
import { updatePlayerInput } from './player/systems';
import { updateMountInput, updateMounting, updateRiders } from './riding/systems';
import { updateConstruction, updateReveal } from './terrain/systems';
import { updateTime } from './time/systems';

export const schedule = [
  updateTime,
  updateToolSwing,
  updateConstruction,
  updateReveal,
  updatePlayerInput,
  updateWanderInput,
  updateMountInput,
  updateOrbitController,
  updateFirstPersonController,
  updateCharacterController,
  moveEntity,
  resolveBoxPlaneCollisions,
  resolveBoxCollisions,
  updateCharacterState,
  updateMounting,
  updateRiders,
  updateFollowTarget,
  moveOrbit,
  applyOrbit,
  applyFirstPerson,
  resetLook,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export function runSchedule(world: World, now: number) {
  for (const system of schedule) system(world, now);
}
