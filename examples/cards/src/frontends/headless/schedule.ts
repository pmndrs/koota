import type { World } from 'koota';
import { moveDraggedCards, updateTransform } from '../../cards/systems';
import { dampUnheldCards, updateCardOrder, updateHandLayout } from '../../hands/systems';
import { collectDragSamples } from '../../input/systems';
import { updateTime } from '../../time/systems';

export const schedule = [
  updateTime,
  collectDragSamples,
  moveDraggedCards,
  updateCardOrder,
  updateHandLayout,
  dampUnheldCards,
  updateTransform,
];

export function runSchedule(world: World) {
  for (const system of schedule) system(world);
}
