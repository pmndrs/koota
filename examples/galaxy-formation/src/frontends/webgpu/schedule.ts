import { schedule as appSchedule } from '../../schedule';
import { drawBlackHoles, followBlackHoles } from './black-holes';
import { drawFlashes, startFlashes } from './flashes';
import { updateReadout } from './panel';
import { adaptExposure, moveCamera, render, updateFrame } from './systems';

// The worker captures events after every step, including steps between two draws.
export const simulationSchedule = [...appSchedule, startFlashes];

// The camera and effects advance every frame, even while physics is busy.
export const schedule = [
  updateFrame,
  followBlackHoles,
  drawFlashes,
  moveCamera,
  drawBlackHoles,
  adaptExposure,
  render,
  updateReadout,
];
