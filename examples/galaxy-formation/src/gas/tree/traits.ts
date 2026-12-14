import { trait } from 'koota';
import { doubles } from '../../workers/buffers';
import { sharedF64, sharedI32 } from '../../workers/fields';

// Radii in point order and squared radii in leaf order.
export const GasKernels = trait(() => ({
  h: doubles(0),
  radius2: doubles(0),
}));

// The box covered by each node's kernels and the next node after its subtree.
export const GasNode = trait({
  minX: sharedF64(0),
  minY: sharedF64(0),
  minZ: sharedF64(0),
  maxX: sharedF64(0),
  maxY: sharedF64(0),
  maxZ: sharedF64(0),
  skip: sharedI32(0),
});

// Results of the last local search, valid until the next search of this tree.
export const GasNeighbors = trait(() => ({
  indices: new Int32Array(0),
  distances: new Float64Array(0),
  count: 0,
}));
