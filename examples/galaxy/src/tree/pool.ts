import {
  type ConfigurableTrait,
  type QueryView,
  type ReadonlyColumns,
  type Table,
  type Trait,
  type TraitRecord,
  type World,
} from 'koota';
import { buildTree } from './build';
import { groupByTable, indexPoints, repairOrder } from './order';
import { OctreeNode, PointOrder, Tree, TreePoint } from './traits';

export type Positions = {
  readonly length: number;
  tables(): readonly (readonly [ReadonlyColumns<typeof TreePoint>, Table, number])[];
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

/** What building and updating need of a tree, whatever its points and nodes carry. */
export type TreePool = Omit<ReturnType<typeof treeOf>, 'points' | 'nodes'> & {
  points: Pick<QueryView, 'length' | 'select'>;
  nodes: Pick<QueryView, 'length' | 'select'>;
};

/** A table's revision advances when its rows change or move, so equal revisions mean equal rows. */
function sourcesChanged({ tables }: TraitRecord<typeof Tree>, sources: Positions) {
  let at = 0;
  let changed = false;
  for (const [, { id, revision }] of sources.tables()) {
    if (tables[at] !== id || tables[at + 1] !== revision) changed = true;
    tables[at++] = id;
    tables[at++] = revision;
  }
  if (tables.length !== at) changed = true;
  tables.length = at;
  return changed;
}

/** Update by entity between builds. New bodies and reused ids need a fresh partition. */
export function updateTree(tree: TreePool, sources: Positions, rebuild: boolean) {
  const state = tree.state;
  const count = sources.length;
  if (count === 0) {
    state.count = state.builtCount = state.nodeCount = 0;
    state.tables.length = 0;
    tree.entity.set(Tree, state);
    return false;
  }
  let changed = count !== state.count;
  state.count = count;
  tree.reservePoints(count);
  const points = tree.points.select(TreePoint, PointOrder);
  if (count > state.builtCount) rebuild = true;
  // Every row is still where the order has it unless a source table changed.
  if (sourcesChanged(state, sources) && !rebuild) {
    for (const [, order, table] of points.tables()) {
      if (table.count !== points.length) throw new Error('Tree points must share one table');
      const result = repairOrder(state, order, sources);
      if (result === 'build') rebuild = true;
      if (result === 'moved') changed = true;
    }
  }

  if (rebuild) {
    buildTree(tree, state, sources);
    state.builtCount = count;
  }

  for (const [positions, order] of points.tables()) {
    if (rebuild) indexPoints(state, order, sources);
    if (changed || rebuild) groupByTable(state, order, positions);
    const { byTable, sourceIndex } = order;
    for (const [{ x, y, z }, { count }, offset] of sources.tables()) {
      for (let j = offset; j < offset + count; j++) {
        const n = byTable[j];
        const row = sourceIndex[n] - offset;
        positions.x[n] = x[row];
        positions.y[n] = y[row];
        positions.z[n] = z[row];
      }
    }
  }
  tree.entity.set(Tree, state);
  return rebuild;
}
