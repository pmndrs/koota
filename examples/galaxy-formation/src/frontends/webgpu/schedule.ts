import type { World } from 'koota';
import { runSteps, schedule as appSchedule } from '../../schedule';
import { drawBlackHoles, followBlackHoles } from './black-holes';
import { drawFlashes, startFlashes } from './flashes';
import { updateReadout } from './panel';
import {
  adaptExposure,
  moveCamera,
  render,
  shadeSprites,
  updateFrame,
  uploadSprites,
} from './systems';
import { Frame } from './traits';

// Each step replaces the lists of outbursts and supernovae. Capture them before the next one.
const step = [...appSchedule, startFlashes];

function stepGalaxy(world: World, now: number) {
  if (runSteps(world, step, () => performance.now() - now < 12)) world.set(Frame, { stale: true });
}

// A frame draws the sprites the frame before uploaded, then steps the simulation and uploads
// those the next will draw. Each system takes the world and the frame's time in milliseconds
export const schedule = [
  updateFrame,
  followBlackHoles,
  drawFlashes,
  moveCamera,
  drawBlackHoles,
  adaptExposure,
  render,
  updateReadout,

  stepGalaxy,
  shadeSprites,
  uploadSprites,
];
