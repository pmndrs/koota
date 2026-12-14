import type { World } from 'koota';
import { treeOf } from '../../tree/pool';
import type { GravityView } from './search';
import { GravityNode, GravityPoint, GravityTree } from './traits';

export function gravityTree(world: World) {
  return treeOf(world, GravityTree, { points: [GravityPoint], node: GravityNode, leafSize: 8 });
}

/** Sum masses in leaf order, then combine the children before their parent. */
export function sumMass({ nodeData, points, pointData, nodes, order, state }: GravityView) {
  const { start, end, first, children, half, minX, minY, minZ, maxX, maxY, maxZ } = nodes;
  const { mass, comX, comY, comZ, width } = nodeData;
  const sorted = pointData.mass;
  for (let node = state.nodeCount - 1; node >= 0; node--) {
    let m = 0;
    let x = 0;
    let y = 0;
    let z = 0;
    if (children[node] > 0) {
      for (let child = first[node], last = child + children[node]; child < last; child++) {
        m += mass[child];
        x += comX[child] * mass[child];
        y += comY[child] * mass[child];
        z += comZ[child] * mass[child];
      }
    } else {
      for (let n = start[node]; n < end[node]; n++) {
        if (order.sourceIndex[n] < 0) sorted[n] = 0;
        if (sorted[n] === 0) continue;
        m += sorted[n];
        x += points.x[n] * sorted[n];
        y += points.y[n] * sorted[n];
        z += points.z[n] * sorted[n];
      }
    }
    mass[node] = m;
    comX[node] = m > 0 ? x / m : 0;
    comY[node] = m > 0 ? y / m : 0;
    comZ[node] = m > 0 ? z / m : 0;
    width[node] = Math.max(
      2 * half[node],
      maxX[node] - minX[node],
      maxY[node] - minY[node],
      maxZ[node] - minZ[node]
    );
  }
}
