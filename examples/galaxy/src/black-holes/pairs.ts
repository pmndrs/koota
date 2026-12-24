import { type Entity, Or, R, system } from 'koota';
import { bodyActions } from '../bodies/actions';
import { Mass, Position, Velocity } from '../bodies/traits';
import { gasActions } from '../gas/actions';
import { kernelGravity } from '../gas/kernel';
import { Gas } from '../gas/traits';
import { SOFTENING } from '../gravity/config';
import { Star } from '../stars/traits';
import { Clock, Time } from '../time/traits';
import { G } from '../units';
import { PAIR_SOFTENING } from './config';
import { BlackHole } from './traits';

function readBody(entity: Entity) {
  return {
    entity,
    hole: entity.get(BlackHole),
    position: entity.get(Position)!,
    velocity: entity.get(Velocity)!,
    mass: entity.get(Mass)!.value,
    smoothing: entity.get(Gas)?.smoothing,
    pull: { x: 0, y: 0, z: 0 },
    limit: Infinity,
  };
}
type Body = ReturnType<typeof readBody>;

// A numerical merger replaces the unresolved stages of binary evolution described by
// Begelman, Blandford & Rees (1980), https://doi.org/10.1038/287307a0
// Keep the older identity, center of mass, linear momentum and unspent feedback energy.
// This model omits gravitational wave mass loss and recoil.
function combine(a: Body, b: Body) {
  if (!a.hole || !b.hole) return;
  const share = b.mass / (a.mass + b.mass);
  for (const axis of ['x', 'y', 'z'] as const) {
    a.position[axis] += (b.position[axis] - a.position[axis]) * share;
    a.velocity[axis] += (b.velocity[axis] - a.velocity[axis]) * share;
  }
  a.mass += b.mass;
  a.hole.mass += b.hole.mass;
  a.hole.reservoir += b.hole.reservoir;
  a.hole.mergedIds = [...a.hole.mergedIds, b.hole.id, ...b.hole.mergedIds];
  for (let i = 0; i < 3; i++) a.hole.spin[i] += b.hole.spin[i];
  a.entity.set(BlackHole, a.hole);
  a.entity.set(Mass, { value: a.mass });
  b.entity.destroy();
}

/**
 * Split the short-range force off the galaxy's much softer tree force. Star particles
 * represent whole populations, so tidal disruptions of individual stars are unresolved.
 * See Hills (1975). https://doi.org/10.1038/254295a0
 */
function forces(bodies: Body[], merge: boolean): number {
  let limit = Infinity;
  for (const body of bodies) {
    body.pull.x = body.pull.y = body.pull.z = 0;
    body.limit = Infinity;
  }
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i];
    // Holes come first. Interactions between ordinary particles stay in the tree.
    if (!a.hole) break;
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      const x = b.position.x - a.position.x;
      const y = b.position.y - a.position.y;
      const z = b.position.z - a.position.z;
      const r2 = x * x + y * y + z * z;
      const d = Math.sqrt(r2 + PAIR_SOFTENING ** 2);
      const mu = G * (a.mass + b.mass);
      const v2 =
        (b.velocity.x - a.velocity.x) ** 2 +
        (b.velocity.y - a.velocity.y) ** 2 +
        (b.velocity.z - a.velocity.z) ** 2;
      // Chen et al. (2022) exclude unbound flybys in Eq. 15. https://arxiv.org/abs/2104.00021
      // Our test uses softened orbital energy. Both the 10 pc separation and the estimated
      // semimajor axis below 20 pc are numerical cutoffs tied to the force resolution.
      const capture = 2 * PAIR_SOFTENING;
      if (merge && b.hole && r2 <= capture ** 2 && mu / d - v2 / 2 > mu / (4 * capture)) {
        combine(a, b);
        bodies.splice(j, 1);
        return forces(bodies, true);
      }
      // Average the hole's pull over the gas cloud, retaining the 5 pc floor.
      // Hold h fixed during this drift. The next gas solve updates it without
      // the variable-h energy correction of Price & Monaghan (2007).
      const local = b.smoothing ? kernelGravity(d, b.smoothing) : 1 / (d * d * d);
      const tree = 1 / (r2 + SOFTENING ** 2) ** 1.5;
      // A broad cloud can already be softer than the tree.
      if (local <= tree) continue;
      const scale = b.smoothing && d < b.smoothing ? Math.cbrt(1 / local) : d;
      // Sample bound orbits often enough for gas pressure and feeding to respond.
      if (v2 < (2 * mu) / scale) {
        const duration = 0.5 / Math.sqrt(local * mu);
        a.limit = Math.min(a.limit, duration);
        b.limit = Math.min(b.limit, duration);
      }
      // Resolve both orbital motion and fast crossings. The tree already supplies the
      // Plummer force with the galaxy softening, so add only the difference.
      limit = Math.min(limit, (0.06 * scale) / Math.sqrt(Math.max(v2, mu / scale)));
      // Return stellar and gas encounters smoothly to the tree.
      const fade = b.hole ? 0 : Math.min(1, Math.max(0, (2 * Math.sqrt(r2)) / SOFTENING - 1));
      const correction = G * (1 - fade * fade * (3 - 2 * fade)) * (local - tree);
      a.pull.x += b.mass * correction * x;
      a.pull.y += b.mass * correction * y;
      a.pull.z += b.mass * correction * z;
      b.pull.x -= a.mass * correction * x;
      b.pull.y -= a.mass * correction * y;
      b.pull.z -= a.mass * correction * z;
    }
  }
  return limit;
}

function kick(bodies: Body[], half: number) {
  for (const { velocity, pull } of bodies) {
    velocity.x += pull.x * half;
    velocity.y += pull.y * half;
    velocity.z += pull.z * half;
  }
}

/** Substep close encounters with equal and opposite impulses, including the gas reaction on each hole. */
export const resolveBlackHolePairs = system((world) => {
  const holes = world.query(BlackHole, Mass, Position, Velocity);
  let remaining = world.get(Time)!.delta;
  const count = holes.length;
  if (!count) return;
  const bodies = holes
    .toArray()
    .map(readBody)
    .sort((a, b) => a.hole!.id - b.hole!.id);
  // Include particles that could have crossed the boundary during this drift.
  // A cloud shared by several holes participates in the joint solve only once.
  const nearby = world.query(Or(Star, Gas), Clock, Mass, Position, Velocity);
  for (const [at, v, table] of nearby.select(R(Position, Velocity)).tables()) {
    for (let row = 0; row < table.count; row++) {
      for (let i = 0; i < count; i++) {
        const { position, velocity } = bodies[i];
        // Most particles cannot reach the encounter sphere even along one axis.
        // Include fast crossings from either side of the hole during this drift.
        const dx = at.x[row] - position.x;
        const vx = v.x[row] - velocity.x;
        if (Math.abs(dx) > SOFTENING + remaining * Math.abs(vx)) continue;
        const r2 = dx * dx + (at.y[row] - position.y) ** 2 + (at.z[row] - position.z) ** 2;
        if (r2 > SOFTENING ** 2) {
          const v2 = vx * vx + (v.y[row] - velocity.y) ** 2 + (v.z[row] - velocity.z) ** 2;
          if (r2 > (SOFTENING + remaining * Math.sqrt(v2)) ** 2) continue;
        }
        const body = readBody(table.entities[row]);
        // Uninitialized gas has no resolved width until its first density solve.
        if (body.smoothing !== 0) bodies.push(body);
        break;
      }
    }
  }
  if (bodies.length < 2) return;
  for (const { position, velocity } of bodies) {
    position.x -= velocity.x * remaining;
    position.y -= velocity.y * remaining;
    position.z -= velocity.z * remaining;
  }
  let limit = forces(bodies, remaining > 0);
  while (remaining > 0) {
    const dt = Math.min(remaining, limit);
    kick(bodies, dt / 2);
    for (const { position, velocity } of bodies) {
      position.x += velocity.x * dt;
      position.y += velocity.y * dt;
      position.z += velocity.z * dt;
    }
    forces(bodies, false);
    kick(bodies, dt / 2);
    remaining -= dt;
    limit = forces(bodies, true);
  }
  for (const { entity, position, velocity, limit, smoothing } of bodies) {
    entity.set(Position, position);
    entity.set(Velocity, velocity);
    if (!Number.isFinite(limit) || !entity.has(Clock)) continue;
    // A gas step includes a half step of heating as well as the velocity kick.
    if (smoothing) gasActions(world).shortenStep(entity, limit);
    else bodyActions(world).shortenStep(entity, limit);
  }
});
