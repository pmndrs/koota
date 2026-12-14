import type { World } from 'koota';
import { fitBounds } from '../../tree/build';
import { treeOf } from '../../tree/pool';
import { GasForce, GasParticle, GasStep } from '../traits';
import type { GasView } from './search';
import { GasNode, GasPoint, GasTree } from './traits';

export function gasTree(world: World) {
  return treeOf(world, GasTree, {
    points: [GasPoint, GasParticle, GasForce, GasStep],
    node: GasNode,
    leafSize: 32,
  });
}

export function linkSiblings({ nodes, nodeData, state }: GasView) {
  // Visit siblings last to first. After the first child's subtree, skip past its parent too.
  // The links stay valid across refits, so every search can follow them without a stack.
  const { first, children } = nodes;
  const { skip } = nodeData;
  skip[0] = -1;
  for (let node = 0; node < state.nodeCount; node++) {
    if (children[node] === 0) continue;
    const base = first[node];
    skip[base] = skip[node];
    for (let n = base + 1; n < base + children[node]; n++) skip[n] = n - 1;
  }
}

/** Updates the box each node's kernels cover after the radii change. */
export function refreshReach({ state, points, order, nodes, nodeData, pointData }: GasView) {
  const { h, radius2 } = pointData;
  for (let n = 0; n < state.builtCount; n++) radius2[n] = h[n] * h[n];
  fitBounds(state, points, order, nodes, nodeData, h);
}
