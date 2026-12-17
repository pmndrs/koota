import { createAdded, type Entity, Not, R, Self, type World } from 'koota';
import { nearestGas } from '../black-holes/surroundings';
import { BlackHole } from '../black-holes/traits';
import { Mass, Position, Velocity } from '../bodies/traits';
import { kernel } from '../gas/kernel';
import { SOFTENING } from '../gravity/config';
import { Star } from '../stars/traits';
import { G } from '../units';
import { NuclearOrbit } from './traits';

// Logarithmic shells start at 0.1 pc. We choose 300 pc as the outer edge because the
// Milky Way's nuclear stellar disk dominates its potential at roughly 30 to 300 pc.
// Sormani et al. (2020) https://doi.org/10.1093/mnras/staa2785
const INNERMOST = 1e-4;
const EDGE = 0.3;
const SHELLS = 64;
const STEP = Math.log(EDGE / INNERMOST) / SHELLS;

const Added = createAdded();

function shellAt(radius: number) {
  return Math.max(0, Math.floor(Math.log(radius / INNERMOST) / STEP));
}

/**
 * The galaxy softens gravity over about a kiloparsec. Estimate where gas that loses its
 * radial motion would circularize below that scale, conserving its specific angular
 * momentum j² = G M(<r) r. Our subgrid model includes formation in place and omits
 * cluster infall. Neumayer, Seth & Böker (2020), §§7.2–7.3, review both channels.
 * https://doi.org/10.1007/s00159-020-00125-0
 *
 * Read newborn stars between formation and aging. Only later estimates of the nuclear
 * mass profile use these orbits. The galaxy keeps the original bodies for all forces.
 */
export function settleStars(world: World) {
  const hole = world.queryFirst(BlackHole, Position, Velocity);
  if (!hole) return;
  const born: Entity[] = [];
  // Stars added before there was a black hole have aged by now
  world.query(Added(Star), Not(NuclearOrbit), Self).each(({ age }, entity) => {
    if (age === 0) born.push(entity);
  });
  if (!born.length) return;

  const center = hole.get(Position)!;
  const inside = new Float64Array(SHELLS);
  // Only the hole itself is a point mass. Its particle also carries unresolved gas.
  inside[0] = hole.get(BlackHole)!.mass;
  const bulk = hole.get(Velocity)!;
  let moving = inside[0];
  let vx = moving * bulk.x;
  let vy = moving * bulk.y;
  let vz = moving * bulk.z;
  world
    .query(R(Position, Velocity, Mass), Not(NuclearOrbit), Not(BlackHole))
    .each((position, velocity, mass) => {
      const dx = position.x - center.x;
      const dy = position.y - center.y;
      const dz = position.z - center.z;
      const squared = dx * dx + dy * dy + dz * dz;
      if (squared >= SOFTENING * SOFTENING) return;
      if (squared < EDGE * EDGE) inside[shellAt(Math.sqrt(squared))] += mass.value;
      moving += mass.value;
      vx += mass.value * velocity.x;
      vy += mass.value * velocity.y;
      vz += mass.value * velocity.z;
    });
  world.query(R(NuclearOrbit, Mass)).each(({ x, y, z }, mass) => {
    inside[shellAt(Math.hypot(x, y, z))] += mass.value;
  });
  for (let shell = 1; shell < SHELLS; shell++) inside[shell] += inside[shell - 1];

  const bodies = world.query(R(Position, Velocity, Mass));
  const gas = world.query(R(Mass, Velocity));
  for (const entity of born) {
    const [position, velocity, { value: own }] = bodies.get(entity);
    const x = position.x - center.x;
    const y = position.y - center.y;
    const z = position.z - center.z;
    const distance = Math.hypot(x, y, z);
    if (distance >= 2 * SOFTENING) continue;

    // Measure the local flow with the same neighbors and kernel as black hole feeding.
    const neighbors = nearestGas(world, position);
    const h = Math.max(neighbors.at(-1)?.r ?? 0, 1e-8) * 1.0001;
    if (own <= 0) continue;
    let cloud = own * kernel(0, h);
    let ux = cloud * velocity.x;
    let uy = cloud * velocity.y;
    let uz = cloud * velocity.z;
    for (const { entity: neighbor, r } of neighbors) {
      const [weight, v] = gas.get(neighbor);
      const share = weight.value * kernel(r, h);
      cloud += share;
      ux += share * v.x;
      uy += share * v.y;
      uz += share * v.z;
    }
    // Leave the newborn out of its own reference frame and enclosed mass.
    const local = distance < SOFTENING ? own : 0;
    const rest = moving - local;
    ux = ux / cloud - (rest > 0 ? (vx - local * velocity.x) / rest : 0);
    uy = uy / cloud - (rest > 0 ? (vy - local * velocity.y) / rest : 0);
    uz = uz / cloud - (rest > 0 ? (vz - local * velocity.z) / rest : 0);
    const jx = y * uz - z * uy;
    const jy = z * ux - x * uz;
    const jz = x * uy - y * ux;
    const turning = Math.hypot(jx, jy, jz);
    if (turning === 0) continue;

    const birthShell = shellAt(distance);
    for (let shell = 0; shell < SHELLS; shell++) {
      const mass = inside[shell] - (shell >= birthShell ? own : 0);
      if (mass <= 0) continue;
      const inner = INNERMOST * Math.exp(shell * STEP);
      const radius = Math.max((turning * turning) / (G * mass), inner);
      if (radius >= inner * Math.exp(STEP)) continue;
      const scale = radius / turning;
      entity.add(
        NuclearOrbit({
          x: jx * scale,
          y: jy * scale,
          z: jz * scale,
          omega: turning / (radius * radius),
        })
      );
      break;
    }
  }
}
