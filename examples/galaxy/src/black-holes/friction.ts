import { R, type World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { kernel } from '../gas/kernel';
import { SOFTENING } from '../gravity/config';
import { DarkMatter } from '../halo/traits';
import { Time } from '../time/traits';
import { G, LIGHT_SPEED } from '../units';
import { BlackHole } from './traits';

/**
 * Unresolved dynamical friction, Tremmel et al. (2015), Eqs. 3–5. https://arxiv.org/abs/1501.07609
 * Their 64 neighbors include stars. Here we use only dark matter for drag since close
 * stellar encounters are integrated directly.
 * Only matter slower than the hole in that local rest frame contributes to its drag.
 */
export function applyFriction(world: World) {
  const { delta } = world.get(Time)!;
  if (delta <= 0) return;
  const background = world
    .query(Position, Velocity, Mass, DarkMatter)
    .select(R(Position, Velocity, Mass));
  if (!background.length) return;
  const nearby: { r2: number; mass: number; x: number; y: number; z: number }[] = [];
  world.query(Velocity, R(Position, BlackHole)).each((velocity, center, hole) => {
    nearby.length = 0;
    let farthest = Infinity;
    for (const [position, motion, weight, { count }] of background.tables()) {
      for (let i = 0; i < count; i++) {
        const r2 =
          (position.x[i] - center.x) ** 2 +
          (position.y[i] - center.y) ** 2 +
          (position.z[i] - center.z) ** 2;
        if (r2 >= farthest) continue;
        let j = nearby.length;
        while (j > 0 && nearby[j - 1].r2 > r2) j--;
        nearby.splice(j, 0, {
          r2,
          mass: weight.value[i],
          x: motion.x[i],
          y: motion.y[i],
          z: motion.z[i],
        });
        if (nearby.length >= 64) {
          nearby.length = 64;
          farthest = nearby[63].r2;
        }
      }
    }
    let total = 0,
      vx = 0,
      vy = 0,
      vz = 0;
    for (const p of nearby) {
      total += p.mass;
      vx += p.mass * p.x;
      vy += p.mass * p.y;
      vz += p.mass * p.z;
    }
    if (!total) return;
    vx /= total;
    vy /= total;
    vz /= total;
    const dx = velocity.x - vx,
      dy = velocity.y - vy,
      dz = velocity.z - vz;
    const v2 = dx * dx + dy * dy + dz * dz;
    const bmin = G * hole.mass * Math.max(1 / v2, 2 / LIGHT_SPEED ** 2);
    if (bmin >= SOFTENING || !v2) return;
    const h = Math.max(SOFTENING, Math.sqrt(nearby[nearby.length - 1].r2));
    let density = 0,
      slow = 0;
    for (const p of nearby) {
      density += p.mass * kernel(Math.sqrt(p.r2), h);
      if ((p.x - vx) ** 2 + (p.y - vy) ** 2 + (p.z - vz) ** 2 < v2) slow += p.mass;
    }
    const drag =
      (4 * Math.PI * G ** 2 * hole.mass * density * (slow / total) * Math.log(SOFTENING / bmin)) /
      v2 ** 1.5;
    // Freeze the coefficient for this step so drag alone cannot reverse the orbit.
    const change = Math.expm1(-drag * delta);
    velocity.x += dx * change;
    velocity.y += dy * change;
    velocity.z += dz * change;
  });
}
