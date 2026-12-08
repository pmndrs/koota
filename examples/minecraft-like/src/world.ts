import { createWorld as createKootaWorld } from 'koota';
import { subscribeBlockGrid } from './blocks/systems';
import { Blocks } from './blocks/traits';
import { subscribeCameraControllerSwap } from './camera/systems';
import { Keys, Pointer, Wheel } from './input/traits';
import { subscribeToolSwing } from './items/systems';
import { sceneActions } from './scene/actions';
import { Construction } from './terrain/traits';
import { Time } from './time/traits';

export function createWorld({ populate = true } = {}) {
  const world = createKootaWorld();
  world.add(Time, Keys, Pointer, Wheel, Blocks, Construction);
  subscribeBlockGrid(world);
  subscribeCameraControllerSwap(world);
  subscribeToolSwing(world);

  if (populate) sceneActions(world).initialize();
  return world;
}
