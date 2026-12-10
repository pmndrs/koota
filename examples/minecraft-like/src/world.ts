import { createWorld as createKootaWorld } from 'koota';
import { subscribeBlockGrid } from './blocks/systems';
import { Blocks } from './blocks/traits';
import { subscribeCameraControllerSwap } from './camera/systems';
import { Controls, Look } from './input/traits';
import { sceneActions } from './scene/actions';
import { Construction } from './terrain/traits';
import { Time } from './time/traits';

export function createWorld({ populate = true } = {}) {
  const world = createKootaWorld();
  world.add(Time, Controls, Look, Blocks, Construction);
  subscribeBlockGrid(world);
  subscribeCameraControllerSwap(world);

  if (populate) sceneActions(world).initialize();
  return world;
}
