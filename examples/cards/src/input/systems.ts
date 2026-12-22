import { Global, R, Self, system } from 'koota';
import { Dragging, DragSamples, Pointer } from './traits';

export const sampleDrag = system((world) => {
  world
    .query(R(Dragging, Global(Pointer)), Global(DragSamples), Self)
    .each(({ offsetX, offsetY }, { x, y }, { pending }, entity) => {
      pending.push({ entity, x: x - offsetX, y: y - offsetY });
    });
});

export const collectDragSamples = system((world) => {
  sampleDrag(world);
  world.query(Global(DragSamples)).each((samples) => {
    samples.current.length = 0;
    [samples.current, samples.pending] = [samples.pending, samples.current];
  });
});
