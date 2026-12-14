import type { Columns, ReadonlyColumns } from 'koota';
import type { Acceleration, Position } from '../bodies/traits';
import { G } from '../units';
import { OPENING_ANGLE, SOFTENING } from './config';
import { type gravitySources, pullAt } from './tree/search';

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
