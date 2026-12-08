import type { World } from 'koota';
import { Dragging, DragSamples, Pointer } from './traits';

export function sampleDrag(world: World) {
  const entity = world.queryFirst(Dragging);
  if (entity === undefined) return;
  const { offsetX, offsetY } = entity.get(Dragging)!;
  const pointer = world.get(Pointer)!;
  world.get(DragSamples)!.pending.push({ entity, x: pointer.x - offsetX, y: pointer.y - offsetY });
}

export function collectDragSamples(world: World) {
  sampleDrag(world);
  const samples = world.get(DragSamples)!;
  samples.current.length = 0;
  [samples.current, samples.pending] = [samples.pending, samples.current];
}
