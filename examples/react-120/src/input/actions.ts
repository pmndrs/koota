import { createActions, type Entity } from 'koota';
import { Dragging } from './traits';

type PointerSample = { pointerId: number; clientX: number; clientY: number };

export const inputActions = createActions((world) => ({
  grab: (entity: Entity, pointer: PointerSample, center: { x: number; y: number }) => {
    if (!world.has(entity) || world.queryFirst(Dragging) !== undefined) return false;
    entity.add(
      Dragging({
        pointerId: pointer.pointerId,
        x: pointer.clientX,
        y: pointer.clientY,
        offsetX: pointer.clientX - center.x,
        offsetY: pointer.clientY - center.y,
      })
    );
    return true;
  },
  move: (entity: Entity, { pointerId, clientX, clientY }: PointerSample) => {
    if (world.has(entity) && entity.get(Dragging)?.pointerId === pointerId) {
      entity.set(Dragging, { x: clientX, y: clientY });
    }
  },
  release: (entity: Entity, pointerId: number) => {
    if (world.has(entity) && entity.get(Dragging)?.pointerId === pointerId) entity.remove(Dragging);
  },
  cancel: () => {
    world.queryFirst(Dragging)?.remove(Dragging);
  },
}));
