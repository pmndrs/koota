import type { World } from 'koota';
import { moveDraggedCards, updateTransform } from './cards/systems';
import { dampUnheldCards, updateCardOrder, updateHandLayout } from './hands/systems';
import { collectDragSamples } from './input/systems';
import { updateTime } from './time/systems';

export const schedule = [
  updateTime,
  collectDragSamples,
  moveDraggedCards,
  updateCardOrder,
  updateHandLayout,
  dampUnheldCards,
  updateTransform,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export function runSchedule(world: World, now: number) {
  for (const system of schedule) system(world, now);
}
