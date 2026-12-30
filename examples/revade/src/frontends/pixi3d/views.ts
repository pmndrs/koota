import type { World } from 'koota';
import type { Container } from 'pixi.js';
import { Mesh3D } from 'pixi3d/pixi7';
import { Bullet } from '../../bullets/traits';
import { Explosion } from '../../combat/traits';
import { IsEnemy } from '../../enemies/traits';
import { Transform } from '../../motion/traits';
import { IsPlayer } from '../../player/traits';
import { createDodecahedron } from './dodecahedron';
import { createExplosion, createShip, createWireframe } from './models';
import { Growth, SceneObject, Ship, Sparks } from './traits';

/**
 * Puts an object on the stage for each entity that enters the game and destroys it when the entity
 * leaves. Attach the views before spawning, since entities already in the world get no object.
 */
export function attachViews(world: World, stage: Container) {
  // Every copy shares the geometry and material of its model.
  const enemyModel = createWireframe(createDodecahedron(), '#ffffff');
  const bulletModel = createWireframe(Mesh3D.createSphere().geometry, '#ff0000');
  const sparkModel = Mesh3D.createSphere(undefined, { radius: 0.2, segments: 8, rings: 8 });

  world.onEnter([IsPlayer, Transform], (player) => {
    const ship = createShip();
    player.add(SceneObject(stage.addChild(ship.object)), Ship(ship));
  });

  world.onEnter([IsEnemy, Transform], (enemy) => {
    const mesh = new Mesh3D(enemyModel.geometry, enemyModel.material);
    enemy.add(SceneObject(stage.addChild(mesh)), Growth);
  });

  world.onEnter([Bullet, Transform], (bullet) => {
    const mesh = new Mesh3D(bulletModel.geometry, bulletModel.material);
    mesh.scale.set(0.2);
    bullet.add(SceneObject(stage.addChild(mesh)));
  });

  world.onEnter([Explosion, Transform], (entity) => {
    const explosion = createExplosion(sparkModel.geometry, entity.get(Explosion)!.count);
    entity.add(SceneObject(stage.addChild(explosion.object)), Sparks(explosion));
  });

  world.onRemove(SceneObject, (entity) => entity.get(SceneObject)!.destroy({ children: true }));
}
