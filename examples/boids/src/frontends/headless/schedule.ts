import type { World } from 'koota';
import { applyAlignment, applyCohesion, applySeparation, avoidEdges } from '../../boids/steering';
import { moveBoids, updateNeighbors } from '../../boids/systems';
import { updateTime } from '../../time/systems';

export const schedule = [
  updateTime,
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
