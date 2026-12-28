import { Global, R, system } from 'koota';
import { Time } from '../time/traits';
import { particleActions } from './actions';
import { GRAVITY } from './config';
import {
  Color,
  Flutter,
  IsExpired,
  ParticleCycle,
  Position,
  Shimmer,
  Size,
  Velocity,
} from './traits';

export const applyGravity = system((world) => {
  const falling = world.query(Velocity, R(Global(Time)));
  for (const { table, globals } of falling.tables()) {
    const { value: velocity } = table.columns;
    const [{ delta }] = globals;
    for (let row = 0; row < table.count; row++) velocity[row * 2 + 1] -= GRAVITY * delta;
  }
});

export const applyFlutter = system((world) => {
  const fluttering = world.query(Velocity, Flutter, R(Global(Time)));
  for (const { table, globals } of fluttering.tables()) {
    const [{ value: velocity }, flutter] = table.columns;
    const [{ delta }] = globals;
    for (let row = 0; row < table.count; row++) {
      const v = row * 2;
      const vy = velocity[v + 1];
      // Catch the air near the apex and on descent so fluttering ribbons hang and drift down.
      if (vy >= 40) continue;
      const phase = (flutter.phase[row] + delta) % 1;
      flutter.phase[row] = phase;
      const wave = phase < 0.5 ? phase * 4 - 1 : 3 - phase * 4;
      const damp = Math.max(0, 1 - flutter.drag[row] * delta);
      velocity[v] = velocity[v] * damp + wave * flutter.sway[row] * delta;
      velocity[v + 1] = vy * damp;
    }
  }
});

export const updateShimmer = system((world) => {
  const shimmering = world.query(Size, Color, Shimmer, R(Global(Time)));
  for (const { table, globals } of shimmering.tables()) {
    const [size, color, shimmer] = table.columns;
    const [{ delta }] = globals;
    for (let row = 0; row < table.count; row++) {
      const phase = (shimmer.phase[row] + shimmer.speed[row] * delta) % 1;
      shimmer.phase[row] = phase;
      const pulse = phase < 0.5 ? phase * 2 : 2 - phase * 2;
      const glint = pulse * pulse * pulse;
      size.value[row] = shimmer.base[row] * (0.7 + 0.6 * glint);
      const flash = glint * 0.65;
      const r = shimmer.rgb[row * 3];
      const g = shimmer.rgb[row * 3 + 1];
      const b = shimmer.rgb[row * 3 + 2];
      const c = row * 4;
      color.rgba[c] = r + (255 - r) * flash;
      color.rgba[c + 1] = g + (255 - g) * flash;
      color.rgba[c + 2] = b + (255 - b) * flash;
    }
  }
});

export const moveParticles = system((world) => {
  const moving = world.query(Position, R(Velocity, Global(Time)));
  for (const { table, globals } of moving.tables()) {
    const [{ value: position }, { value: velocity }] = table.columns;
    const [{ delta }] = globals;
    for (let row = 0; row < table.count; row++) {
      position[row * 3] += velocity[row * 2] * delta;
      position[row * 3 + 1] += velocity[row * 2 + 1] * delta;
    }
  }
});

export const markExpiredParticles = system((world) => {
  const particles = world
    .query(Position, Velocity, Size, Color)
    .select(R(Position, Global(ParticleCycle)));
  world.defer(() => {
    for (const {
      table,
      globals: [{ floor }],
      archetype: { entities },
    } of particles.tables()) {
      const position = table.columns;
      for (let row = 0; row < table.count; row++) {
        if (position.value[row * 3 + 1] < floor) entities[row].add(IsExpired);
      }
    }
  });
});

export const recycleParticles = system((world) => {
  const expired = world.query(IsExpired);
  const expiredCount = expired.length;
  if (expiredCount === 0) return;
  expired.destroyAll();
  if (!world.get(ParticleCycle)!.drain) particleActions(world).spawn(expiredCount);
});

export const refillParticles = system((world) => {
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
});
