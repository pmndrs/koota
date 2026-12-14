import type { Columns, ReadonlyColumns } from 'koota';
import type { Acceleration, Position } from '../bodies/traits';
import { G } from '../units';
import { OPENING_ANGLE, SOFTENING } from './config';
import type { gravitySources } from './tree';

export type GravityWork = {
  kind: 'gravity';
  sources: ReturnType<typeof gravitySources>;
  position: ReadonlyColumns<typeof Position>;
  acceleration: Columns<typeof Acceleration>;
  rows: Int32Array;
  count: number;
};

export function solveGravity(
  { sources, position, acceleration, rows }: GravityWork,
  start: number,
  end: number
) {
  const pull = { x: 0, y: 0, z: 0 };
  for (let n = start; n < end; n++) {
    const row = rows[n];
    pullAt(
      sources,
      position.x[row],
      position.y[row],
      position.z[row],
      OPENING_ANGLE,
      SOFTENING,
      pull
    );
    acceleration.x[row] = G * pull.x;
    acceleration.y[row] = G * pull.y;
    acceleration.z[row] = G * pull.z;
  }
}

// A private traversal stack per thread.
const stack = new Int32Array(256);

/**
 * Sums the pull of every mass on a point, in units where G is 1. A node is taken whole when its
 * width over its distance is under the opening angle, the Barnes & Hut 1986 criterion, and a leaf
 * that is not sums its bodies one by one. A body sits at no distance from itself, so its own pull
 * comes to nothing.
 */
function pullAt(
  {
    sortedX,
    sortedY,
    sortedZ,
    first,
    children,
    start,
    end,
    count,
    nodes,
    sorted,
  }: ReturnType<typeof gravitySources>,
  x: number,
  y: number,
  z: number,
  openingAngle: number,
  softening: number,
  out: { x: number; y: number; z: number }
) {
  const { mass, comX, comY, comZ, width } = nodes;
  const opening2 = openingAngle * openingAngle;
  const softening2 = softening * softening;
  let ax = 0;
  let ay = 0;
  let az = 0;
  let top = 0;
  if (count > 0) stack[top++] = 0;

  while (top > 0) {
    const node = stack[--top];
    let dx = comX[node] - x;
    let dy = comY[node] - y;
    let dz = comZ[node] - z;
    let r2 = dx * dx + dy * dy + dz * dz;
    if (width[node] * width[node] > opening2 * r2) {
      if (children[node] > 0) {
        for (let child = first[node], last = child + children[node]; child < last; child++) {
          if (mass[child] > 0) stack[top++] = child;
        }
        continue;
      }
      for (let n = start[node]; n < end[node]; n++) {
        const m = sorted[n];
        if (m === 0) continue;
        dx = sortedX[n] - x;
        dy = sortedY[n] - y;
        dz = sortedZ[n] - z;
        r2 = dx * dx + dy * dy + dz * dz + softening2;
        const strength = m / (r2 * Math.sqrt(r2));
        ax += dx * strength;
        ay += dy * strength;
        az += dz * strength;
      }
      continue;
    }

    r2 += softening2;
    const strength = mass[node] / (r2 * Math.sqrt(r2));
    ax += dx * strength;
    ay += dy * strength;
    az += dz * strength;
  }

  out.x = ax;
  out.y = ay;
  out.z = az;
}
