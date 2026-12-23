import { Schedule } from 'directed';
import type { SceneGraph } from '../create-scene-graph.ts';
import { dirtyNodes } from './dirty-nodes.ts';
import { propagateTotals } from './propagate-totals.ts';

export function createSchedule() {
  const schedule = new Schedule<SceneGraph>();
  const dirty = (graph: SceneGraph) => dirtyNodes(graph.world, graph);
  const propagate = ({ world }: SceneGraph) => propagateTotals(world);
  schedule.add(dirty);
  schedule.add(propagate, { after: dirty });
  schedule.build();
  return schedule;
}
