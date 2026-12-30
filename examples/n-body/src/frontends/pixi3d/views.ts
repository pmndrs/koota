import type { World } from 'koota';
import { Color, type InstancedStandardMaterial } from 'pixi3d/pixi7';
import { Circle, Position } from '../../bodies/traits';
import { Repulsor } from '../../repulsors/traits';
import type { createScene } from './scene';
import { CircleInstance } from './traits';

/**
 * Draws an instance of the circle for each body that enters the world, until it leaves. Instances
 * draw in the order they are created, so repulsors go on top.
 */
export function attachBodies(world: World, { app, circle }: ReturnType<typeof createScene>) {
  world.onEnter([Position, Circle], (body) => {
    const instance = app.stage.addChild(circle.createInstance());
    const material = instance.material as InstancedStandardMaterial;
    if (body.has(Repulsor)) material.baseColor = new Color(1, 0, 0);
    body.add(CircleInstance(instance));
  });

  world.onRemove(CircleInstance, (body) => body.get(CircleInstance)!.destroy({ children: true }));
}
