import type { Columns, Table, TraitRecord } from 'koota';
import type { OctreeNode, PointOrder, Tree, TreePoint } from './traits';

type Pool<C extends unknown[]> = {
  readonly length: number;
  eachTable(visit: (...columns: [...C, Table]) => void): void;
};

export type TreeView<P, N> = {
  state: TraitRecord<typeof Tree>;
  points: Columns<typeof TreePoint>;
  order: Columns<typeof PointOrder>;
  pointData: P;
  nodes: Columns<typeof OctreeNode>;
  nodeData: N;
};

/** Borrow both tables for one synchronous walk. Only shared numeric columns go to workers. */
export function withTree<P, N>(
  tree: {
    state: TraitRecord<typeof Tree>;
    points: Pool<[Columns<typeof TreePoint>, Columns<typeof PointOrder>, P]>;
    nodes: Pool<[Columns<typeof OctreeNode>, N]>;
  },
  visit: (view: TreeView<P, N>) => void
) {
  const { state } = tree;
  if (state.nodeCount === 0) return;
  tree.points.eachTable((points, order, pointData, table) => {
    if (table.count !== tree.points.length) throw new Error('Tree points must share one table');
    tree.nodes.eachTable((nodes, nodeData, table) => {
      if (table.count !== tree.nodes.length) throw new Error('Octree nodes must share one table');
      visit({ state, points, order, pointData, nodes, nodeData });
    });
  });
}
