import { R, type TraitRecord, type World } from 'koota';
import { Mass, Velocity } from '../bodies/traits';
import type { Neighbor } from '../gas/actions';
import { kernel } from '../gas/kernel';
import { Gas } from '../gas/traits';
import { soundSpeedOf } from '../units';

/**
 * Estimate feeding conditions from the nearest gas. The sample radius can exceed the
 * Bondi radius, so this is a local flow estimate even with refined gravity.
 * Resolution limits, Beckmann et al. (2018). https://arxiv.org/abs/1803.03014
 * Gas mass refinement for comparison, Curtis & Sijacki (2015). https://arxiv.org/abs/1502.03445
 */
export function survey(world: World, neighbors: Neighbor[], own: TraitRecord<typeof Velocity>) {
  // The kernel reaches just past the farthest neighbor.
  const h = neighbors.length > 0 ? neighbors[neighbors.length - 1].r * 1.0001 : 0;
  let density = 0;
  let available = 0;
  let sound = 0;
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let lx = 0;
  let ly = 0;
  let lz = 0;
  let incoming = 0;
  let inwardMass = 0;
  const pattern: [number, number, number, number] = [0, 0, 0, 0];
  const bodies = world.query(R(Mass, Velocity, Gas));
  for (const { entity, dx, dy, dz, r } of neighbors) {
    const [mass, velocity, gas] = bodies.get(entity);
    const bodyMass = mass.value;
    available += bodyMass;
    if (!bodyMass || !h) continue;
    const m = bodyMass * kernel(r, h);
    const x = velocity.x - own.x;
    const y = velocity.y - own.y;
    const z = velocity.z - own.z;
    density += m;
    sound += m * soundSpeedOf(gas.energy);
    vx += m * x;
    vy += m * y;
    vz += m * z;
    lx += m * (dy * z - dz * y);
    ly += m * (dz * x - dx * z);
    lz += m * (dx * y - dy * x);

    // Apply the shell flux Σ m |v_r| / Δr to inward motion around the hole.
    // Muratov et al. (2015) use it for galactic winds. https://arxiv.org/abs/1501.03155
    // Measure only inward motion in the black hole's rest frame.
    if (r < 0.5 * h) continue;
    const radial = (dx * x + dy * y + dz * z) / r;
    if (radial >= 0) continue;
    const weight = -bodyMass * radial;
    incoming += weight;
    inwardMass += bodyMass;
    // Project onto the galaxy's xz plane. The second harmonic preserves opposing
    // streams even when their mean direction cancels. Polar infall adds no bias.
    const cos = dz / r;
    const sin = dx / r;
    pattern[0] += weight * cos;
    pattern[1] += weight * sin;
    pattern[2] += weight * (cos * cos - sin * sin);
    pattern[3] += weight * 2 * cos * sin;
  }

  if (incoming > 0) {
    for (let i = 0; i < pattern.length; i++) pattern[i] /= incoming;
  }
  const scale = density > 0 ? 1 / (density * h) : 0;
  const gasRotation: [number, number, number] = [lx * scale, ly * scale, lz * scale];
  return {
    available,
    density,
    soundSpeed: density > 0 ? sound / density : 0,
    speed: density > 0 ? Math.hypot(vx, vy, vz) / density : 0,
    // Angular momentum per unit mass divided by the kernel radius, Rosas-Guevara et al. 2015.
    rotation: density > 0 ? Math.hypot(lx, ly, lz) / density / h : 0,
    inflow: {
      inflowRate: h > 0 ? incoming / (0.5 * h) : 0,
      inflowRadius: h,
      inflowSpeed: inwardMass > 0 ? incoming / inwardMass : 0,
      gasRotation,
      inflowPattern: pattern,
    },
  };
}
