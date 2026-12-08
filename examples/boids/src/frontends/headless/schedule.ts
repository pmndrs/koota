import type { World } from 'koota';
import {
  applyAlignment,
  applyCohesion,
  applySeparation,
  avoidEdges,
  moveBoids,
} from '../../boids/systems';
import { rebuildNeighborGrid, updateNeighbors } from '../../neighbors/systems';
import { updateTime } from '../../time/systems';

export const schedule = [
  updateTime,
  rebuildNeighborGrid,
  updateNeighbors,
  applyCohesion,
  applySeparation,
  applyAlignment,
  avoidEdges,
  moveBoids,
];

export function runSchedule(world: World) {
  for (const system of schedule) system(world);
}
