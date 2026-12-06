import type { Entity, World } from 'koota';
import { Position, Velocity, type VectorColumns } from '../bodies/traits';
import { Gas } from '../gas/traits';
import { Time } from '../shared';
import { SUPERNOVA_DELAY, SUPERNOVA_KICK, SUPERNOVA_RADIUS } from './config';
import { type Supernova, Star, Supernovae } from './traits';

const step = { delta: 0, events: [] as Supernova[] };

function age(star: { age: number }, position: { x: number; y: number; z: number }, entity: Entity) {
  const before = star.age;
  star.age += step.delta;
  if (before < SUPERNOVA_DELAY && star.age >= SUPERNOVA_DELAY) {
    step.events.push({ entity, x: position.x, y: position.y, z: position.z });
  }
}

function blast(position: VectorColumns, velocity: VectorColumns, row: number) {
  const x = position.x[row];
  const y = position.y[row];
  const z = position.z[row];
  for (let i = 0; i < step.events.length; i++) {
    const event = step.events[i];
    const dx = x - event.x;
    const dy = y - event.y;
    const dz = z - event.z;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 === 0 || r2 >= SUPERNOVA_RADIUS * SUPERNOVA_RADIUS) continue;

    const r = Math.sqrt(r2);
    const kick = (SUPERNOVA_KICK * (1 - r / SUPERNOVA_RADIUS)) / r;
    velocity.x[row] += dx * kick;
    velocity.y[row] += dy * kick;
    velocity.z[row] += dz * kick;
  }
}

/**
 * Stars age, and a cluster's massive stars blow up once they burn out. The blast pushes nearby
 * gas away, which stops it forming more stars for a while. The supernovae are kept on the world
 * for other systems to read until the next step.
 */
export function explodeSupernovae(world: World) {
  step.delta = world.get(Time)!.delta;
  step.events = world.get(Supernovae)!;
  step.events.length = 0;

  world.query(Star, Position).each(age);
  if (step.events.length === 0) return;

  world.query(Position, Velocity, Gas).select(Position, Velocity).eachRow(blast);
}
