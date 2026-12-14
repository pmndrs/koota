import { trait, type Entity } from 'koota';
import { doubles, indices } from '../workers/buffers';
import { sharedF64, sharedI32 } from '../workers/fields';

// The points in table order at the start of the step.
export const TreePoints = trait(() => ({
  count: 0,
  entities: [] as Entity[],
  x: doubles(0),
  y: doubles(0),
  z: doubles(0),
}));

// Leaf order survives a refit. A point whose entity left has index -1.
export const SpatialOrder = trait(() => ({
  order: indices(0),
  sortedX: doubles(0),
  sortedY: doubles(0),
  sortedZ: doubles(0),
  // Each table's span holds its own row numbers in leaf order.
  spatialRows: new Int32Array(0),
  tableOffsets: new Int32Array(0),
  cursors: new Int32Array(0),
  nodeCount: 0,
  needsRows: true,
  needsBuild: true,
  // The entity at each place when built and the place of each entity by its id.
  builtCount: 0,
  built: [] as Entity[],
  places: new Int32Array(0),
}));

// Each node covers points in [start, end) and has contiguous children from first.
export const OctreeNode = trait({
  start: sharedI32(0),
  end: sharedI32(0),
  first: sharedI32(0),
  children: sharedI32(0),
  half: sharedF64(0),
  minX: sharedF64(0),
  minY: sharedF64(0),
  minZ: sharedF64(0),
  maxX: sharedF64(0),
  maxY: sharedF64(0),
  maxZ: sharedF64(0),
});
