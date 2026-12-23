import { system } from 'koota';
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

const steps = [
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
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
