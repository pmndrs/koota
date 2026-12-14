import {
  type ConfigurableTrait,
  type ReadonlyColumns,
  type Table,
  type Trait,
  type World,
} from 'koota';
import { buildTree, fitBounds } from './build';
import { gather, groupByTable, indexPoints, repairOrder } from './order';
import { OctreeNode, PointOrder, Tree, TreePoint } from './traits';

export type Positions = {
  readonly length: number;
  eachTable(visit: (position: ReadonlyColumns<typeof TreePoint>, table: Table) => void): void;
};

type Component = Trait & ConfigurableTrait;

// Each pool occupies one table. Append rows between walks so child and point indices stay valid.
function reserve(
  world: World,
  pool: { readonly length: number },
  size: number,
  ...traits: ConfigurableTrait[]
) {
  for (let i = pool.length; i < size; i++) world.spawn(...traits);
  if (pool.length < size) throw new Error('Grow tree pools outside a deferred walk');
}

export function treeOf<P extends Component, N extends Component>(
  world: World,
  Root: Trait,
  {
    points: [Point, ...extra],
    node: Node,
    leafSize,
  }: { points: [P, ...Component[]]; node: N; leafSize: number }
) {
  const entity = world.queryFirst(Tree, Root)!;
  const points = world
    .query(TreePoint, PointOrder, Point, ...extra)
    .select(TreePoint, PointOrder, Point);
  const nodes = world.query(OctreeNode, Node);
  return {
    entity,
    leafSize,
    points,
    nodes,
    get state() {
      return entity.get(Tree)!;
    },
    reservePoints(size: number) {
      reserve(world, points, size, TreePoint, PointOrder, Point, ...extra);
    },
    reserveNodes(size: number) {
      reserve(world, nodes, size, OctreeNode, Node);
    },
  };
}

export type TreePool = ReturnType<typeof treeOf>;

/** Update by entity between builds. New bodies and reused ids need a fresh partition. */
export function updateTree(tree: TreePool, sources: Positions, rebuild: boolean) {
  const state = tree.state;
  const count = sources.length;
  if (count === 0) {
    state.count = state.builtCount = state.nodeCount = 0;
    tree.entity.set(Tree, state);
    return false;
  }
  let changed = count !== state.count;
  state.count = count;
  tree.reservePoints(count);
  const points = tree.points.select(TreePoint, PointOrder);
  if (count > state.builtCount) rebuild = true;
  if (!rebuild) {
    points.eachTable((_, order, table) => {
      if (table.count !== points.length) throw new Error('Tree points must share one table');
      const result = repairOrder(state, order, sources);
      if (result === 'build') rebuild = true;
      if (result === 'moved') changed = true;
    });
  }

  if (rebuild) {
    buildTree(tree, state, sources);
    state.builtCount = count;
  }

  points.eachTable((positions, order) => {
    if (rebuild) indexPoints(state, order, sources);
    if (changed || rebuild) groupByTable(state, order, positions);
    sources.eachTable(({ x, y, z }, table) => {
      gather(order, table, x, positions.x);
      gather(order, table, y, positions.y);
      gather(order, table, z, positions.z);
    });
    tree.nodes.select(OctreeNode).eachTable((nodes, table) => {
      if (table.count !== tree.nodes.length) throw new Error('Octree nodes must share one table');
      fitBounds(state, positions, order, nodes);
    });
  });
  tree.entity.set(Tree, state);
  return rebuild;
}
