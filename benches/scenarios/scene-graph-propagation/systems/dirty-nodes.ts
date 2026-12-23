import { system } from 'koota';
import type { SceneGraph } from '../create-scene-graph.ts';
import { Value } from '../traits.ts';

export const dirtyNodes = system((_, graph: SceneGraph) => {
  const batch = graph.batches[graph.frames % graph.batches.length];
  for (let i = 0; i < batch.length; i++) {
    const entity = batch[i];
    entity.set(Value, { value: (graph.frames + entity.id()) % 65 });
  }
  graph.frames++;
});
