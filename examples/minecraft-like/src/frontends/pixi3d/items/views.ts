import type { World } from 'koota';
import { type Container3D, Mesh3D } from 'pixi3d/pixi7';
import { HeldBy, Item } from '../../../items/traits';
import type { BlockTextures, Models } from '../assets';
import { CharacterRig } from '../characters/traits';
import { PixiScene } from '../traits';
import { createCarriedItem, createHandItem } from './models';
import { ItemObjects } from './traits';

/** Creates the objects of each item and shows them while a character holds it. */
export function attachItems(world: World, { hammer }: Models, { dirt }: BlockTextures) {
  const { hand, pipeline, shadow } = world.get(PixiScene)!;

  function castShadows(node: Container3D) {
    if (node instanceof Mesh3D) pipeline.enableShadows(node, shadow);
    for (const child of node.children) castShadows(child as Container3D);
  }

  world.onEnter([Item], (item) => {
    const { kind } = item.get(Item)!;
    const carried = createCarriedItem(kind, hammer, dirt);
    const inHand = createHandItem(kind, hammer, dirt);
    castShadows(carried);
    hand.hold(inHand);
    inHand.visible = false;
    item.add(ItemObjects({ carried, inHand }));
  });

  world.onAdd(HeldBy, (item, holder) => {
    const { carried, inHand } = item.get(ItemObjects)!;
    holder.get(CharacterRig)!.joint('RightArm').addChild(carried);
    inHand.visible = true;
  });

  world.onRemove(HeldBy, (item) => {
    const { carried, inHand } = item.get(ItemObjects)!;
    carried.parent?.removeChild(carried);
    inHand.visible = false;
  });

  world.onRemove(ItemObjects, (item) => {
    const { carried, inHand } = item.get(ItemObjects)!;
    carried.destroy({ children: true });
    inHand.destroy({ children: true });
  });
}
