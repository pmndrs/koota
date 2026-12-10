import { createActions, type Entity } from 'koota';
import { Dragging } from './traits';

type Point = { x: number; y: number };

export const inputActions = createActions((world) => ({
  grab: (entity: Entity, { x, y }: Point, center: Point) => {
    if (!world.has(entity) || world.queryFirst(Dragging) !== undefined) return false;
    entity.add(Dragging({ x, y, offsetX: x - center.x, offsetY: y - center.y }));
    return true;
  },
  move: (entity: Entity, { x, y }: Point) => {
    if (world.has(entity) && entity.has(Dragging)) entity.set(Dragging, { x, y });
  },
  release: (entity: Entity) => {
    if (world.has(entity)) entity.remove(Dragging);
  },
  cancel: () => {
    world.queryFirst(Dragging)?.remove(Dragging);
  },
}));
