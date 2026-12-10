import type { World } from 'koota';
import {
  applyAlignment,
  applyCohesion,
  applySeparation,
  avoidEdges,
  avoidPointer,
  followAirCurrents,
  moveBoids,
} from './boids/systems';
import { rebuildNeighborGrid, updateNeighbors } from './neighbors/systems';
import { updateTime } from './time/systems';

export const schedule = [
  updateTime,
  rebuildNeighborGrid,
  updateNeighbors,
  applyCohesion,
  applySeparation,
  applyAlignment,
  followAirCurrents,
  avoidEdges,
  avoidPointer,
  moveBoids,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export function runSchedule(world: World, now: number) {
  for (const system of schedule) system(world, now);
}
