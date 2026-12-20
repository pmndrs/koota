import { createActions, type TraitRecord } from 'koota';
import { dragActions } from '../input/actions';
import { Card, Position, Rotation, Scale, Velocity } from './traits';

export const cardActions = createActions((world) => {
  const drag = dragActions(world);
  return {
    spawn: (data: TraitRecord<typeof Card>) =>
      world.spawn(Card(data), Position, Rotation, Scale, Velocity),
    startDrag: drag.start,
    endDrag: drag.end,
  };
});
