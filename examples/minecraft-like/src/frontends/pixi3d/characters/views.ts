import type { Entity, World } from 'koota';
import { Container3D, type glTFAsset } from 'pixi3d/pixi7';
import { BoxCollider } from '../../../physics/traits';
import { Pig } from '../../../pigs/traits';
import { Player } from '../../../player/traits';
import { Position } from '../../../transform';
import { createModel, type Models } from '../assets';
import { PixiScene, SceneObject } from '../traits';
import { Rig } from './rig';
import { CharacterRig } from './traits';

/** Puts a model on the stage for the player and each pig. */
export function attachCharacters(world: World, models: Models) {
  const { app, pipeline, shadow } = world.get(PixiScene)!;

  function addModel(entity: Entity, asset: glTFAsset) {
    const model = createModel(asset);
    pipeline.enableShadows(model, shadow);

    // Center the model on the collider with its feet on the ground.
    const object = new Container3D();
    object.addChild(model);
    const { center, min } = model.getBoundingBox();
    const { size } = entity.get(BoxCollider)!;
    model.position.set(-center.x, -min.y - size.y / 2, -center.z);

    entity.add(SceneObject(app.stage.addChild(object)), CharacterRig(new Rig(model)));
  }

  world.onEnter([Player, Position, BoxCollider], (player) => addModel(player, models.player));
  world.onEnter([Pig, Position, BoxCollider], (pig) => addModel(pig, models.pig));
}
