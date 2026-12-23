import { system } from 'koota';
import { moveDraggedCards, updateTransform } from './cards/systems';
import { dampUnheldCards, updateCardOrder, updateHandLayout } from './hands/systems';
import { collectDragSamples } from './input/systems';
import { updateTime } from './time/systems';

const steps = [
  updateTime,
  collectDragSamples,
  moveDraggedCards,
  updateCardOrder,
  updateHandLayout,
  dampUnheldCards,
  updateTransform,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
