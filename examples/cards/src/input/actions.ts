import { createActions, type Entity, type TraitRecord } from 'koota';
import { sampleDrag } from './systems';
import { Dragging, DragSamples, Pointer } from './traits';

export const dragActions = createActions((world) => ({
  start: (
    entity: Entity,
    pointer: TraitRecord<typeof Pointer>,
    center: TraitRecord<typeof Pointer>
  ) => {
    if (!world.has(entity) || world.queryFirst(Dragging) !== undefined) return false;
    world.set(Pointer, pointer);
    world.get(DragSamples)!.pending.push({ entity, x: center.x, y: center.y, pickup: true });
    entity.add(Dragging({ offsetX: pointer.x - center.x, offsetY: pointer.y - center.y }));
    return true;
  },

  move: (entity: Entity, pointer: TraitRecord<typeof Pointer>) => {
    if (world.queryFirst(Dragging) === entity) world.set(Pointer, pointer);
  },

  end: (entity: Entity, pointer?: TraitRecord<typeof Pointer>) => {
    if (world.queryFirst(Dragging) !== entity) return;
    if (pointer) world.set(Pointer, pointer);
    // Preserve the release before the next gesture takes ownership of the pointer.
    sampleDrag(world);
    entity.remove(Dragging);
  },

  cancel: (entity: Entity) => {
    if (world.queryFirst(Dragging) === entity) entity.remove(Dragging);
  },
}));
