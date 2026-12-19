import type { World } from 'koota';
import { treeOf } from '../../tree/pool';
import type { GravityView } from './search';
import { GravityNode, GravityPoint, GravityTree } from './traits';

export function gravityTree(world: World) {
  return treeOf(world, GravityTree, { points: [GravityPoint], node: GravityNode, leafSize: 8 });
}

/**
 * A branch small enough to process on one thread is one batch. Pack its nodes from
 * the front, children first. Pack their shared ancestors from the back, parents first.
 * Moving points keep the same branches between builds.
 */
export function orderBranches({ nodes, nodeData, state }: GravityView) {
  const { first, children, start, end } = nodes;
  const { postorder, batchEnd } = nodeData;
  let next = 0;
  let upper = state.nodeCount;
  let batches = 0;

  function visit(node: number, insideBatch: boolean) {
    const split = !insideBatch && children[node] > 0 && end[node] - start[node] > 256;
    if (split) postorder[--upper] = node;
    for (let child = first[node], last = child + children[node]; child < last; child++) {
      visit(child, !split);
    }
    if (split) return;
    postorder[next++] = node;
    if (!insideBatch) batchEnd[batches++] = next;
  }
  visit(0, false);
  return batches;
}
