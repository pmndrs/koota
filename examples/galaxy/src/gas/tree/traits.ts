import { f64, i32, trait } from 'koota';

export const GasTree = trait();
export const GasPoint = trait({ h: f64.shared(0), radius2: f64.shared(0) });

// The box covered by each node's kernels and the next node after its subtree.
export const GasNode = trait({
  minX: f64.shared(0),
  minY: f64.shared(0),
  minZ: f64.shared(0),
  maxX: f64.shared(0),
  maxY: f64.shared(0),
  maxZ: f64.shared(0),
  skip: i32.shared(0),
});
