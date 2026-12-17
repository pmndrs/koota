import type { GravityView } from './search';

export type RefitWork = Pick<GravityView, 'points' | 'nodes' | 'nodeData'> & {
  kind: 'refit';
  sorted: Float64Array;
  sourceIndex: Int32Array;
  count: number;
};

/** Refit the branches of a run of batches, each one independent of the others. */
export function refitBranches(work: RefitWork, start: number, end: number) {
  const { batchEnd } = work.nodeData;
  refit(work, start === 0 ? 0 : batchEnd[start - 1], batchEnd[end - 1]);
}

/** Refit bounds and mass together. Every parent sums its children in the same order on any thread. */
export function refit(
  { nodes, nodeData, points, sorted, sourceIndex }: RefitWork,
  from: number,
  to: number
) {
  const { start, end, first, children, half, minX, minY, minZ, maxX, maxY, maxZ } = nodes;
  const { postorder, mass, comX, comY, comZ, width } = nodeData;
  const { x: px, y: py, z: pz } = points;
  for (let k = from; k < to; k++) {
    const node = postorder[k];
    let m = 0;
    let x = 0;
    let y = 0;
    let z = 0;
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    if (children[node] > 0) {
      for (let c = first[node], last = c + children[node]; c < last; c++) {
        const value = mass[c];
        m += value;
        x += comX[c] * value;
        y += comY[c] * value;
        z += comZ[c] * value;
        x0 = Math.min(x0, minX[c]);
        y0 = Math.min(y0, minY[c]);
        z0 = Math.min(z0, minZ[c]);
        x1 = Math.max(x1, maxX[c]);
        y1 = Math.max(y1, maxY[c]);
        z1 = Math.max(z1, maxZ[c]);
      }
    } else {
      for (let i = start[node], last = end[node]; i < last; i++) {
        if (sourceIndex[i] < 0) {
          sorted[i] = 0;
          continue;
        }
        const value = sorted[i];
        m += value;
        x += px[i] * value;
        y += py[i] * value;
        z += pz[i] * value;
        x0 = Math.min(x0, px[i]);
        y0 = Math.min(y0, py[i]);
        z0 = Math.min(z0, pz[i]);
        x1 = Math.max(x1, px[i]);
        y1 = Math.max(y1, py[i]);
        z1 = Math.max(z1, pz[i]);
      }
    }
    mass[node] = m;
    comX[node] = m > 0 ? x / m : 0;
    comY[node] = m > 0 ? y / m : 0;
    comZ[node] = m > 0 ? z / m : 0;
    minX[node] = x0;
    minY[node] = y0;
    minZ[node] = z0;
    maxX[node] = x1;
    maxY[node] = y1;
    maxZ[node] = z1;
    width[node] = Math.max(2 * half[node], x1 - x0, y1 - y0, z1 - z0);
  }
}
