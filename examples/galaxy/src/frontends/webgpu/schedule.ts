import { physics } from '../../schedule';
import { drawBlackHoles, followBlackHoles } from './black-holes';
import { drawFlashes, startFlashes } from './flashes';
import { adaptExposure, interpolateSprites, moveCamera, render, updateFrame } from './systems';

// The worker captures events after every step, including steps between two draws.
export const simulationSchedule = [...physics, startFlashes];

// The camera and effects advance every frame, even while physics is busy.
export const schedule = [
  updateFrame,
  followBlackHoles,
  interpolateSprites,
  drawFlashes,
  moveCamera,
  drawBlackHoles,
  adaptExposure,
  render,
];
