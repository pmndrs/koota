import { createWorld as createKootaWorld } from 'koota';
import { Vector3 } from 'three';
import { blockActions } from './blocks/actions';
import { subscribeBlockGrid } from './blocks/systems';
import { Blocks } from './blocks/traits';
import { cameraActions } from './camera/actions';
import { subscribeCameraControllerSwap } from './camera/systems';
import { Keys, Pointer, Wheel } from './input/traits';
import { hotbar } from './items/hotbar';
import { itemActions } from './items/actions';
import { subscribeToolSwing } from './items/systems';
import { playerActions } from './player/actions';
import { terrainActions } from './terrain/actions';
import { Construction } from './terrain/traits';
import { Time } from './time/traits';

export function createWorld() {
  const world = createKootaWorld();
  world.add(Time, Keys, Pointer, Wheel, Blocks, Construction);
  subscribeBlockGrid(world);
  subscribeCameraControllerSwap(world);
  subscribeToolSwing(world);

  const player = playerActions(world).spawn({ position: [0, 10, 0] });
  const items = itemActions(world);
  for (const kind of hotbar) items.give(player, items.spawn(kind));
  items.select(player, hotbar[0]);
  terrainActions(world).spawnGround();
  blockActions(world).place(new Vector3(0, 0.5, -5));
  cameraActions(world).spawn(player);
  return world;
}
