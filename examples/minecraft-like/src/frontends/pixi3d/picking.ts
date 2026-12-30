import type { Entity, World } from 'koota';
import { Camera } from 'pixi3d/pixi7';
import { Plane, Ray, Vector3 } from 'three';
import { Blocks } from '../../blocks/traits';
import { itemActions } from '../../items/actions';
import { Mining } from '../../items/traits';
import { BoxCollider } from '../../physics/traits';
import { Player } from '../../player/traits';
import { Ground } from '../../terrain/traits';
import { Position } from '../../transform';

/** Uses the held item on whatever the pointer presses. Returns a function that stops it. */
export function attachPicking(world: World, view: HTMLCanvasElement) {
  const { interactWith, stopMining } = itemActions(world);

  // The block grid finds a block faster than testing the mesh of each one.
  function pick(event: PointerEvent) {
    const { origin, direction } = Camera.main.screenToRay(event.offsetX, event.offsetY)!;
    const ray = new Ray(new Vector3(...origin.array), new Vector3(...direction.array).normalize());
    const isSolid = (block: Entity) => block.has(BoxCollider);
    const hit = world.get(Blocks)!.raycast(ray.origin, ray.direction, 64, isSolid);
    if (hit) {
      const point = ray.at(hit.distance, new Vector3());
      return { surface: hit.entity, point, normal: hit.normal };
    }

    const surface = world.queryFirst(Ground, Position);
    if (surface === undefined) return;
    const normal = new Vector3(0, 1, 0);
    const plane = new Plane().setFromNormalAndCoplanarPoint(normal, surface.get(Position)!);
    const point = ray.intersectPlane(plane, new Vector3());
    if (point) return { surface, point, normal };
  }

  function press(event: PointerEvent) {
    const target = event.button === 0 && pick(event);
    if (target) interactWith(target.surface, target);
  }
  // Mining ends when the pointer moves off the block.
  function move(event: PointerEvent) {
    const mined = world.queryFirst(Player)?.targetFor(Mining);
    if (mined !== undefined && pick(event)?.surface !== mined) stopMining();
  }

  const controller = new AbortController();
  const options = { signal: controller.signal };
  view.addEventListener('pointerdown', press, options);
  view.addEventListener('pointermove', move, options);
  view.addEventListener('pointerleave', stopMining, options);
  return () => controller.abort();
}
