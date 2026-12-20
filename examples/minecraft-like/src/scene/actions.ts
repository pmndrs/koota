import { createActions } from 'koota';
import { Vector3 } from 'three';
import { blockActions } from '../blocks/actions';
import { cameraActions } from '../camera/actions';
import { hotbar } from '../items/hotbar';
import { itemActions } from '../items/actions';
import { playerActions } from '../player/actions';
import { terrainActions } from '../terrain/actions';

export const sceneActions = createActions((world) => ({
  initialize: () => {
    const player = playerActions(world).spawn({ position: [0, 10, 0] });
    const items = itemActions(world);
    const entities = [player];
    for (const kind of hotbar) {
      const item = items.spawn(kind);
      items.give(player, item);
      entities.push(item);
    }
    items.select(player, hotbar[0]);
    entities.push(terrainActions(world).spawnGround());
    const block = blockActions(world).place(new Vector3(0, 0.5, -5));
    if (block !== undefined) entities.push(block);
    entities.push(cameraActions(world).spawn(player));
    return entities;
  },
}));
