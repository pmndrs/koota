import type { Entity, World } from 'koota';
import { Acceleration, Mass, type MassColumns, Position, type VectorColumns } from '../bodies/traits';
import { Clock, type ClockColumns, type ClockRecord, Time } from '../time/traits';
import { G } from '../units';
import { ACCURACY, OPENING_ANGLE, SOFTENING } from './config';
import { addBody, pullAt, resizeBodies, updateBodyTree } from './tree';

type Vector = { x: number; y: number; z: number };

const pull = { x: 0, y: 0, z: 0 };
// The sum of the active bodies' forces, and the mean leftover pull measured when all were active,
// which exact gravity would leave at zero
const total = { x: 0, y: 0, z: 0, mass: 0 };
const drift = { x: 0, y: 0, z: 0 };
const walk = { now: 0, active: 0 };

function collect(position: Vector, mass: { value: number }, clock: ClockRecord, entity: Entity) {
  addBody(entity, position.x, position.y, position.z, mass.value);
  if (clock.end === walk.now) walk.active++;
}

function accelerate(
  position: VectorColumns,
  mass: MassColumns,
  acceleration: VectorColumns,
  clock: ClockColumns,
  row: number
) {
  if (clock.end[row] !== walk.now) return;
  pullAt(position.x[row], position.y[row], position.z[row], OPENING_ANGLE, SOFTENING, pull);
  acceleration.x[row] = G * pull.x;
  acceleration.y[row] = G * pull.y;
  acceleration.z[row] = G * pull.z;

  const m = mass.value[row];
  total.x += acceleration.x[row] * m;
  total.y += acceleration.y[row] * m;
  total.z += acceleration.z[row] * m;
  total.mass += m;
  walk.active++;
}

function cancelDrift(acceleration: VectorColumns, clock: ClockColumns, row: number) {
  if (clock.end[row] !== walk.now) return;
  acceleration.x[row] -= drift.x;
  acceleration.y[row] -= drift.y;
  acceleration.z[row] -= drift.z;
  // No body may fall more than a small share of the softening in one step
  const pull = Math.hypot(acceleration.x[row], acceleration.y[row], acceleration.z[row]);
  clock.limit[row] = Math.min(clock.limit[row], Math.sqrt((2 * ACCURACY * SOFTENING) / pull));
}

/**
 * Every body pulls on every other, dark matter, gas, stars and black holes alike, and the bodies
 * whose step ends now feel it. A far node pulls on a body without the body pulling back on each of
 * its masses, so the pulls do not cancel exactly and the whole system would slowly drift. When
 * every body is active the leftover is measured, and it is taken back from every pull.
 */
export function updateGravity(world: World) {
  const query = world.query(Position, Mass, Acceleration, Clock);
  if (query.length === 0) return;
  walk.now = world.get(Time)!.now;

  resizeBodies(query.length);
  walk.active = 0;
  query.select(Position, Mass, Clock).each(collect);
  // The tree is built again when every body is active, and refit to where they moved between
  updateBodyTree(walk.active === query.length);

  total.x = total.y = total.z = total.mass = 0;
  walk.active = 0;
  query.select(Position, Mass, Acceleration, Clock).eachRow(accelerate);
  if (walk.active === query.length) {
    drift.x = total.x / total.mass;
    drift.y = total.y / total.mass;
    drift.z = total.z / total.mass;
  }
  query.select(Acceleration, Clock).eachRow(cancelDrift);
}
