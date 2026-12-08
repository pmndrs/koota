import { Global, R, type World } from 'koota';
import { Time } from '../time/traits';
import { particleActions } from './actions';
import { GRAVITY } from './config';
import { Color, IsExpired, ParticleCycle, Position, Size, Velocity } from './traits';

export function applyGravity(world: World) {
  const { delta } = world.get(Time)!;
  world.query(Velocity).eachRow((velocity, row) => {
    velocity.value[row * 2 + 1] -= GRAVITY * delta;
  });
}

export function moveParticles(world: World) {
  const { delta } = world.get(Time)!;
  world.query(Position, R(Velocity)).eachRow((position, velocity, row) => {
    position.value[row * 3] += velocity.value[row * 2] * delta;
    position.value[row * 3 + 1] += velocity.value[row * 2 + 1] * delta;
  });
}

export function markExpiredParticles(world: World) {
  world
    .query(Position, Velocity, Size, Color)
    .select(R(Position, Global(ParticleCycle)))
    .each((position, { floor }, entity) => {
      if (position.value[1] < floor) entity.add(IsExpired);
    });
}

export function recycleParticles(world: World) {
  const expired = world.query(IsExpired);
  const expiredCount = expired.length;
  if (expiredCount === 0) return;
  expired.destroyAll();
  if (!world.get(ParticleCycle)!.drain) particleActions(world).spawn(expiredCount);
}

export function refillParticles(world: World) {
  const { drain, refilling, limit } = world.get(ParticleCycle)!;
  if (!drain || limit === 0) return;

  const count = world.query(Position, Velocity, Size, Color).length;
  if (!refilling) {
    if (count === 0) world.set(ParticleCycle, { refilling: true });
    return;
  }
  if (count > limit * 0.95) {
    world.set(ParticleCycle, { refilling: false });
    return;
  }
  const batch = Math.max(limit * 0.01, count * 0.5);
  particleActions(world).spawn(Math.min(Math.ceil(batch), limit - count));
}

export const particleSystems = [
  applyGravity,
  moveParticles,
  markExpiredParticles,
  recycleParticles,
  refillParticles,
] as const;
