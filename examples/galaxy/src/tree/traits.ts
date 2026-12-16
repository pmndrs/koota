import { type Entity, f64, i32, trait } from 'koota';

// Each tree has one root. Its inverse lookup is indexed by body id, including gaps. Tables holds
// the id and revision of each source table as the tree last saw them.
export const Tree = trait({
  count: 0,
  builtCount: 0,
  nodeCount: 0,
  pointById: () => new Int32Array(0),
  tables: () => [] as number[],
});

// Each node covers a contiguous range of points in leaf order.
export const TreePoint = trait({
  x: f64.shared(0),
  y: f64.shared(0),
  z: f64.shared(0),
});

// sourceIndex maps a leaf slot to its input index, or -1 after removal. pointIndex is the inverse.
export const PointOrder = trait({
  entity: 0 as Entity,
  sourceIndex: i32.shared(-1),
  pointIndex: i32(0),
  // Each source table has a span of leaf slots, kept in search order.
  offset: i32(0),
  cursor: i32(0),
  byTable: i32(0),
  active: i32.shared(0),
});

// Each node covers points in [start, end) and has contiguous children from first.
export const OctreeNode = trait({
  start: i32.shared(0),
  end: i32.shared(0),
  first: i32.shared(0),
  children: i32.shared(0),
  half: f64.shared(0),
  minX: f64.shared(0),
  minY: f64.shared(0),
  minZ: f64.shared(0),
  maxX: f64.shared(0),
  maxY: f64.shared(0),
  maxZ: f64.shared(0),
});
