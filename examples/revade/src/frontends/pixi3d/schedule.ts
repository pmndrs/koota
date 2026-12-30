import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { growObjects, syncExplosions, syncShip, syncTransforms } from './systems';

// The PixiJS application draws its stage after the ticker runs this.
export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncTransforms(world);
  growObjects(world);
  syncShip(world);
  syncExplosions(world);
  updateFps(world);
  drawFps(world);
});
