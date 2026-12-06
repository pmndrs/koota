import type { World } from 'koota';
import { Mass, type MassColumns, Position, Velocity, type VectorColumns } from '../bodies/traits';
import { Time } from '../shared';
import { OPENING_ANGLE, SOFTENING } from './config';
import { finishOctree, insertBody, pullAt, resetOctree } from './octree';

const bounds = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
const pull = { x: 0, y: 0, z: 0, delta: 0 };

function measure(position: VectorColumns, row: number) {
  const x = position.x[row];
  const y = position.y[row];
  const z = position.z[row];
  if (x < bounds.minX) bounds.minX = x;
  if (y < bounds.minY) bounds.minY = y;
  if (z < bounds.minZ) bounds.minZ = z;
  if (x > bounds.maxX) bounds.maxX = x;
  if (y > bounds.maxY) bounds.maxY = y;
  if (z > bounds.maxZ) bounds.maxZ = z;
}

function insert(position: VectorColumns, mass: MassColumns, row: number) {
  insertBody(position.x[row], position.y[row], position.z[row], mass.value[row]);
}

function accelerate(position: VectorColumns, velocity: VectorColumns, row: number) {
  pullAt(position.x[row], position.y[row], position.z[row], OPENING_ANGLE, SOFTENING, pull);
  velocity.x[row] += pull.x * pull.delta;
  velocity.y[row] += pull.y * pull.delta;
  velocity.z[row] += pull.z * pull.delta;
}

/** Every body pulls on every other, dark matter, gas, stars and black holes alike. */
export function updateGravity(world: World) {
  const bodies = world.query(Position, Velocity, Mass);
  if (bodies.length === 0) return;

  bounds.minX = bounds.minY = bounds.minZ = Infinity;
  bounds.maxX = bounds.maxY = bounds.maxZ = -Infinity;
  bodies.select(Position).eachRow(measure);

  const { minX, minY, minZ, maxX, maxY, maxZ } = bounds;
  resetOctree(minX, minY, minZ, maxX, maxY, maxZ, bodies.length);
  bodies.select(Position, Mass).eachRow(insert);
  finishOctree();

  pull.delta = world.get(Time)!.delta;
  bodies.select(Position, Velocity).eachRow(accelerate);
}
