import type { World } from 'koota';
import { handleRepulse } from './handle-repulse';
import { moveBodies } from './move-bodies.rs';
import { setInitial } from './set-initial';
import { updateColor } from './update-color.rs';
import { updateGravity } from './update-gravity.rs';
import { updateTime } from './update-time';

export function schedule(ctx: { world: World }) {
  setInitial(ctx);
  updateTime(ctx);
  updateGravity(ctx);
  handleRepulse(ctx);
  moveBodies(ctx);
  updateColor(ctx);
}
