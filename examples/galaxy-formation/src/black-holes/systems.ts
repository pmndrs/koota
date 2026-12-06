import type { Entity, World } from 'koota';
import { Mass, type MassColumns, Position, Velocity, type VectorColumns } from '../bodies/traits';
import { Gas } from '../gas/traits';
import { Time } from '../shared';
import { ACCRETION_RADIUS, FRICTION, FRICTION_RADIUS, MERGE_RADIUS } from './config';
import { BlackHole } from './traits';

type Vector = { x: number; y: number; z: number };

// A copy of the black holes, read while walking the matter around them
const holes = {
  count: 0,
  entities: [] as Entity[],
  x: [] as number[],
  y: [] as number[],
  z: [] as number[],
  vx: [] as number[],
  vy: [] as number[],
  vz: [] as number[],
  mass: [] as number[],
  reach2: [] as number[],
  // What each gathers in a walk, as mass and mass weighted velocity
  gathered: [] as number[],
  gatheredX: [] as number[],
  gatheredY: [] as number[],
  gatheredZ: [] as number[],
};

function copyHole(position: Vector, velocity: Vector, mass: { value: number }, entity: Entity) {
  const i = holes.count++;
  holes.entities[i] = entity;
  holes.x[i] = position.x;
  holes.y[i] = position.y;
  holes.z[i] = position.z;
  holes.vx[i] = velocity.x;
  holes.vy[i] = velocity.y;
  holes.vz[i] = velocity.z;
  holes.mass[i] = mass.value;
  holes.gathered[i] = 0;
  holes.gatheredX[i] = 0;
  holes.gatheredY[i] = 0;
  holes.gatheredZ[i] = 0;
}

function copyHoles(world: World) {
  holes.count = 0;
  world.query(BlackHole, Position, Velocity, Mass).select(Position, Velocity, Mass).each(copyHole);
  return holes.count;
}

function swallow(position: Vector, velocity: Vector, mass: { value: number }, entity: Entity) {
  for (let i = 0; i < holes.count; i++) {
    const dx = position.x - holes.x[i];
    const dy = position.y - holes.y[i];
    const dz = position.z - holes.z[i];
    if (dx * dx + dy * dy + dz * dz >= holes.reach2[i]) continue;

    holes.gathered[i] += mass.value;
    holes.gatheredX[i] += mass.value * velocity.x;
    holes.gatheredY[i] += mass.value * velocity.y;
    holes.gatheredZ[i] += mass.value * velocity.z;
    entity.destroy();
    return;
  }
}

/** Black holes swallow the gas that comes close, and take on its mass and momentum. */
export function accreteGas(world: World) {
  if (copyHoles(world) === 0) return;

  for (let i = 0; i < holes.count; i++) {
    const reach = ACCRETION_RADIUS * Math.cbrt(holes.mass[i] / 1000);
    holes.reach2[i] = reach * reach;
  }
  world.query(Position, Velocity, Mass, Gas).select(Position, Velocity, Mass).each(swallow);

  for (let i = 0; i < holes.count; i++) {
    const entity = holes.entities[i];
    const swallowed = holes.gathered[i];
    const hole = entity.get(BlackHole)!;
    entity.set(BlackHole, { feeding: hole.feeding * 0.98 + swallowed });
    if (swallowed === 0) continue;

    const mass = holes.mass[i] + swallowed;
    entity.set(Mass, { value: mass });
    entity.set(Velocity, {
      x: (holes.mass[i] * holes.vx[i] + holes.gatheredX[i]) / mass,
      y: (holes.mass[i] * holes.vy[i] + holes.gatheredY[i]) / mass,
      z: (holes.mass[i] * holes.vz[i] + holes.gatheredZ[i]) / mass,
    });
  }
}

function surround(position: VectorColumns, velocity: VectorColumns, mass: MassColumns, row: number) {
  const x = position.x[row];
  const y = position.y[row];
  const z = position.z[row];
  const m = mass.value[row];
  for (let i = 0; i < holes.count; i++) {
    const dx = x - holes.x[i];
    const dy = y - holes.y[i];
    const dz = z - holes.z[i];
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 === 0 || r2 >= FRICTION_RADIUS * FRICTION_RADIUS) continue;

    holes.gathered[i] += m;
    holes.gatheredX[i] += m * velocity.x[row];
    holes.gatheredY[i] += m * velocity.y[row];
    holes.gatheredZ[i] += m * velocity.z[row];
  }
}

/**
 * A heavy body moving through lighter matter pulls a wake behind it that drags it back, which is
 * called dynamical friction. Here each black hole's velocity eases toward the mean flow of the
 * matter around it, so black holes lose their orbits and sink to the center.
 */
export function sinkBlackHoles(world: World) {
  if (copyHoles(world) === 0) return;

  world.query(Position, Velocity, Mass).eachRow(surround);

  const ease = Math.min(1, FRICTION * world.get(Time)!.delta);
  for (let i = 0; i < holes.count; i++) {
    const around = holes.gathered[i];
    if (around === 0) continue;

    const vx = holes.vx[i];
    const vy = holes.vy[i];
    const vz = holes.vz[i];
    holes.entities[i].set(Velocity, {
      x: vx + (holes.gatheredX[i] / around - vx) * ease,
      y: vy + (holes.gatheredY[i] / around - vy) * ease,
      z: vz + (holes.gatheredZ[i] / around - vz) * ease,
    });
  }
}

/** Black holes that meet merge, keeping their total mass and momentum. */
export function mergeBlackHoles(world: World) {
  const count = copyHoles(world);
  if (count < 2) return;

  for (let a = 0; a < count; a++) {
    if (holes.mass[a] === 0) continue;
    for (let b = a + 1; b < count; b++) {
      if (holes.mass[b] === 0) continue;
      const dx = holes.x[b] - holes.x[a];
      const dy = holes.y[b] - holes.y[a];
      const dz = holes.z[b] - holes.z[a];
      if (dx * dx + dy * dy + dz * dz >= MERGE_RADIUS * MERGE_RADIUS) continue;

      // The lighter one falls into the heavier, which moves to their center of mass
      const [keep, lose] = holes.mass[a] >= holes.mass[b] ? [a, b] : [b, a];
      const mass = holes.mass[keep] + holes.mass[lose];
      const share = holes.mass[lose] / mass;
      holes.x[keep] += (holes.x[lose] - holes.x[keep]) * share;
      holes.y[keep] += (holes.y[lose] - holes.y[keep]) * share;
      holes.z[keep] += (holes.z[lose] - holes.z[keep]) * share;
      holes.vx[keep] += (holes.vx[lose] - holes.vx[keep]) * share;
      holes.vy[keep] += (holes.vy[lose] - holes.vy[keep]) * share;
      holes.vz[keep] += (holes.vz[lose] - holes.vz[keep]) * share;
      holes.mass[keep] = mass;
      holes.mass[lose] = 0;
      holes.entities[lose].destroy();

      const survivor = holes.entities[keep];
      survivor.set(Mass, { value: mass });
      survivor.set(Position, { x: holes.x[keep], y: holes.y[keep], z: holes.z[keep] });
      survivor.set(Velocity, { x: holes.vx[keep], y: holes.vy[keep], z: holes.vz[keep] });
      if (keep === b) break;
    }
  }
}
