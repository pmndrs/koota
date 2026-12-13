import { drawBlackHoles, followBlackHoles } from './black-holes';
import { drawFlashes } from './flashes';
import { updateReadout } from './panel';
import {
  adaptExposure,
  moveCamera,
  render,
  shadeSprites,
  stepGalaxy,
  updateFrame,
  uploadSprites,
} from './systems';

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
