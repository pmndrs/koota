import { system } from 'koota';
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

const steps = [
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
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
