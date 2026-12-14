import type { ReadonlyColumns, Table, World } from 'koota';
import type { Mass, Position } from '../../bodies/traits';
import { addPoints, buildTree, copyColumn, refitTree, resizeTree, treeOf } from '../../space/tree';
import { doubles, indices } from '../../workers/buffers';
import { type GravityView, withGravityNodes } from './search';
import { GravityMasses, GravityNode, GravityTargets } from './traits';

export function gravityTree(world: World) {
  const entity = world.queryFirst(GravityMasses)!;
  return { ...treeOf(world, entity, GravityNode), masses: entity.get(GravityMasses)! };
}

export type GravityTree = ReturnType<typeof gravityTree>;

/** Empties the tree for a number of bodies, which addBodies then fills. */
export function resizeBodies(gravity: GravityTree, count: number) {
  resizeTree(gravity, count);
  const { masses, points, entity } = gravity;
  const size = points.x.length;
  if (masses.added.length >= size) return;
  entity.get(GravityTargets)!.rows = indices(size);
  masses.added = new Float64Array(size);
  masses.sorted = doubles(size);
}

/** Adds a table of bodies with their masses. */
export function addBodies(
  tree: GravityTree,
  position: ReadonlyColumns<typeof Position>,
  mass: ReadonlyColumns<typeof Mass>,
  table: Table
) {
  addPoints(tree, position, table);
  copyColumn(table, mass.value, tree.masses.added);
}

export function updateBodyTree(
  tree: GravityTree,
  rebuild: boolean,
  visit: (view: GravityView) => void
) {
  if (rebuild || tree.spatial.needsBuild) buildTree(tree, 8);
  withGravityNodes(tree, (view) => {
    refitTree(tree, view.nodes);
    sumMass(view);
    visit(view);
  });
}

/** Sum the mass under each node from the bodies added. */
function sumMass(tree: GravityView) {
  const { field, masses, spatial } = tree;
  const { order, sortedX, sortedY, sortedZ } = spatial;
  const { start, end, first, children, half, minX, minY, minZ, maxX, maxY, maxZ } = tree.nodes;
  const { mass, comX, comY, comZ, width } = field;
  const sorted = masses.sorted;
  for (let n = 0; n < spatial.builtCount; n++) {
    sorted[n] = order[n] < 0 ? 0 : masses.added[order[n]];
  }
  // Children come after their parent, so walking backward finishes them first
  for (let node = spatial.nodeCount - 1; node >= 0; node--) {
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
        if (sorted[n] === 0) continue;
        m += sorted[n];
        x += sortedX[n] * sorted[n];
        y += sortedY[n] * sorted[n];
        z += sortedZ[n] * sorted[n];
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
