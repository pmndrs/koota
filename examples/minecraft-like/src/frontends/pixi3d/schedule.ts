import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { raiseBlocks } from './blocks/systems';
import { posePigs, posePlayer } from './characters/systems';
import { syncDebug } from './debug/systems';
import { moveHand } from './items/systems';
import { syncCamera, syncSun, syncTransforms } from './systems';

// The PixiJS application draws its stage after the ticker runs this.
export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncTransforms(world);
  syncCamera(world);
  syncSun(world);
  raiseBlocks(world);
  posePlayer(world);
  posePigs(world);
  moveHand(world);
  syncDebug(world);
  updateFps(world);
  drawFps(world);
});
