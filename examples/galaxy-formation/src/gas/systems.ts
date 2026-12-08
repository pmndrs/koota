import type { Entity, World } from 'koota';
import { shortenStep } from '../bodies/motion';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { TICK } from '../time/steps';
import { Clock, type ClockRecord, Time } from '../time/traits';
import { ADIABATIC_INDEX } from '../units';
import { kernel, kernelSlope, NEIGHBORS } from './kernel';
import { Gas, type GasRecord } from './traits';
import { addGas, found, findNear, gasTree, refreshReach, resizeGasTree, updateGasTree } from './tree';

type Vector = { x: number; y: number; z: number };

// Monaghan 1997 artificial viscosity, which turns the kinetic energy of colliding flows into heat
// in shocks the way real gas does in a thin shock front
const VISCOSITY = 1;
// The share of the time a signal takes to cross a kernel that one step may last, from GADGET-2
const COURANT = 0.15;
// How many times longer than its neighbor's a particle's step may be. A particle on a long step
// would not notice a neighbor that a shock or a supernova just set moving, Saitoh & Makino 2009
const NEIGHBOR_RATIO = 4;

// What each particle brings to its pairs this step, by its place in the neighbor tree. Particles
// whose step has not ended bring what they had when it last did
const particles = {
  mass: new Float64Array(0),
  vx: new Float64Array(0),
  vy: new Float64Array(0),
  vz: new Float64Array(0),
  density: new Float64Array(0),
  // Pressure over density squared, the term each side brings to the pressure force
  term: new Float64Array(0),
  sound: new Float64Array(0),
  balsara: new Float64Array(0),
  // The particle's step in megayears, or zero when it ends now and its forces are due
  step: new Float64Array(0),
  // The longest step the neighbors of an active particle allow it
  limit: new Float64Array(0),
};
const walk = { now: 0, half: 0, active: 0 };
// Neighbors on steps too long for a particle beside them, to wake once the forces are done
const sleepers = new Map<Entity, number>();

function resizeParticles(size: number) {
  if (particles.mass.length >= size) return;
  for (const key of Object.keys(particles) as (keyof typeof particles)[]) {
    particles[key] = new Float64Array(size);
  }
}

function place(
  position: Vector,
  velocity: Vector,
  mass: { value: number },
  gas: GasRecord,
  clock: ClockRecord,
  entity: Entity
) {
  const i = addGas(entity, position.x, position.y, position.z, gas.smoothing);
  particles.mass[i] = mass.value;
  particles.vx[i] = velocity.x;
  particles.vy[i] = velocity.y;
  particles.vz[i] = velocity.z;
  particles.density[i] = gas.density;
  particles.term[i] = gas.density > 0 ? gas.pressure / (gas.density * gas.density) : 0;
  particles.sound[i] = gas.soundSpeed;
  particles.balsara[i] = gas.balsara;
  particles.step[i] = clock.end === walk.now ? 0 : (clock.end - clock.start) * TICK;
  if (clock.end === walk.now) walk.active++;
  particles.limit[i] = Infinity;
  gas.index = i;
}

// The distances to the particles the last search found, so the kernel radius can be adjusted
// without searching again
const distances = { value: new Float64Array(0), count: 0 };

function gather(x: number, y: number, z: number, radius: number) {
  const count = findNear(x, y, z, radius);
  if (distances.value.length < count) distances.value = new Float64Array(count * 2);
  for (let n = 0; n < count; n++) {
    const j = found.indices[n];
    const dx = gasTree.x[j] - x;
    const dy = gasTree.y[j] - y;
    const dz = gasTree.z[j] - z;
    distances.value[n] = Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  distances.count = count;
}

/** Sums the kernel over the gathered neighbors, as the number of neighbors a radius holds. */
function neighborsWithin(h: number) {
  let sum = 0;
  for (let n = 0; n < distances.count; n++) sum += kernel(distances.value[n], h);
  return ((4 * Math.PI) / 3) * h * h * h * sum;
}

/**
 * Finds the kernel radius that holds the target number of neighbors, then sums the density and
 * the divergence and curl of the velocity over them. The divergence and curl tell shocks, where
 * viscosity belongs, from shear, where it would brake the disk's rotation, Balsara 1995.
 */
function estimateDensity(gas: GasRecord) {
  const i = gas.index;
  if (particles.step[i] !== 0) return;
  const x = gasTree.x[i];
  const y = gasTree.y[i];
  const z = gasTree.z[i];
  let h = gas.smoothing;
  let reach = 0;
  for (let iteration = 0; iteration < 12; iteration++) {
    if (h > reach) {
      reach = h * 1.25;
      gather(x, y, z, reach);
    }
    const held = neighborsWithin(h);
    if (Math.abs(held - NEIGHBORS) < 1) break;
    h *= Math.min(1.25, Math.max(0.8, Math.cbrt(NEIGHBORS / held)));
  }
  if (h > reach) gather(x, y, z, h);

  let density = 0;
  let divergence = 0;
  let curlX = 0;
  let curlY = 0;
  let curlZ = 0;
  for (let n = 0; n < distances.count; n++) {
    const r = distances.value[n];
    if (r >= h) continue;
    const j = found.indices[n];
    const m = particles.mass[j];
    density += m * kernel(r, h);
    if (r === 0) continue;

    const dx = x - gasTree.x[j];
    const dy = y - gasTree.y[j];
    const dz = z - gasTree.z[j];
    const vx = particles.vx[i] - particles.vx[j];
    const vy = particles.vy[i] - particles.vy[j];
    const vz = particles.vz[i] - particles.vz[j];
    const slope = (m * kernelSlope(r, h)) / r;
    divergence -= slope * (vx * dx + vy * dy + vz * dz);
    curlX -= slope * (vy * dz - vz * dy);
    curlY -= slope * (vz * dx - vx * dz);
    curlZ -= slope * (vx * dy - vy * dx);
  }

  const energy = Math.max(gas.energy, 0);
  gas.smoothing = h;
  gas.density = density;
  gas.pressure = (ADIABATIC_INDEX - 1) * density * energy;
  gas.soundSpeed = Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * energy);
  const shock = Math.abs(divergence) / density;
  const shear = Math.hypot(curlX, curlY, curlZ) / density;
  gas.balsara = shock / (shock + shear + (1e-4 * gas.soundSpeed) / h);

  gasTree.h[i] = h;
  particles.density[i] = density;
  particles.term[i] = gas.pressure / (density * density);
  particles.sound[i] = gas.soundSpeed;
  particles.balsara[i] = gas.balsara;
}

/**
 * Adds the pressure and viscous forces from every particle that shares a kernel with this one,
 * and the heating they do. Each pair's force is the same both ways, so when both particles are
 * active momentum is kept exactly. The step is limited to the time a sound wave or shock takes to
 * cross a fraction of the kernel, and neighbors on much longer steps are woken.
 */
function applyPressure(gas: GasRecord, acceleration: Vector, clock: ClockRecord) {
  const i = gas.index;
  if (particles.step[i] !== 0) return;
  const p = particles;
  const x = gasTree.x[i];
  const y = gasTree.y[i];
  const z = gasTree.z[i];
  const h = gasTree.h[i];
  const count = findNear(x, y, z, h, true);
  let ax = 0;
  let ay = 0;
  let az = 0;
  let heating = 0;
  let signal = p.sound[i];

  for (let n = 0; n < count; n++) {
    const j = found.indices[n];
    if (j === i) continue;
    const dx = x - gasTree.x[j];
    const dy = y - gasTree.y[j];
    const dz = z - gasTree.z[j];
    const r = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (r === 0) continue;

    const slopeI = kernelSlope(r, h);
    const slopeJ = kernelSlope(r, gasTree.h[j]);
    // The closing speed along the line between them, negative when they approach
    const closing =
      ((p.vx[i] - p.vx[j]) * dx + (p.vy[i] - p.vy[j]) * dy + (p.vz[i] - p.vz[j]) * dz) / r;

    let viscosity = 0;
    if (closing < 0) {
      const pairSignal = p.sound[i] + p.sound[j] - 3 * closing;
      signal = Math.max(signal, pairSignal);
      const meanDensity = (p.density[i] + p.density[j]) / 2;
      const switchOn = (p.balsara[i] + p.balsara[j]) / 2;
      viscosity = (((-VISCOSITY / 2) * pairSignal * closing) / meanDensity) * switchOn;
    }

    const meanSlope = (slopeI + slopeJ) / 2;
    const force = (p.mass[j] * (p.term[i] * slopeI + p.term[j] * slopeJ + viscosity * meanSlope)) / r;
    ax -= force * dx;
    ay -= force * dy;
    az -= force * dz;
    heating += p.mass[j] * (p.term[i] * slopeI + (viscosity * meanSlope) / 2) * closing;
  }

  acceleration.x += ax;
  acceleration.y += ay;
  acceleration.z += az;
  gas.energyRate = heating;
  const step = Math.min((COURANT * h) / signal, p.limit[i]);
  clock.limit = Math.min(clock.limit, step);

  // The search results still hold the neighbors
  const longest = NEIGHBOR_RATIO * step;
  for (let n = 0; n < count; n++) {
    const j = found.indices[n];
    if (p.step[j] === 0) p.limit[j] = Math.min(p.limit[j], longest);
    else if (p.step[j] > longest) {
      const entity = gasTree.entities[j];
      sleepers.set(entity, Math.min(sleepers.get(entity) ?? Infinity, longest));
    }
  }
}

function applyLimit(gas: GasRecord, clock: ClockRecord) {
  const limit = particles.limit[gas.index];
  if (particles.step[gas.index] === 0 && limit < clock.limit) clock.limit = limit;
}

/**
 * Updates the neighbor tree over all the gas, then finds the density of each particle whose step
 * ends now and adds pressure and viscous forces to the accelerations gravity set.
 */
export function updateGas(world: World) {
  const gas = world.query(Position, Velocity, Mass, Acceleration, Gas, Clock);
  walk.now = world.get(Time)!.now;
  resizeGasTree(gas.length);
  resizeParticles(gasTree.x.length);
  walk.active = 0;
  gas.select(Position, Velocity, Mass, Gas, Clock).each(place);
  // The tree is built again when all the gas is active, and refit to where it moved between
  updateGasTree(walk.active === gasTree.count);
  if (gasTree.count === 0) return;

  gas.select(Gas).each(estimateDensity);
  refreshReach();
  sleepers.clear();
  gas.select(Gas, Acceleration, Clock).each(applyPressure);
  // A particle that took its forces before a neighbor limited it still needs the limit
  gas.select(Gas, Clock).each(applyLimit);
  for (const [entity, step] of sleepers) shortenGasStep(world, entity, step);
}

function heat(gas: GasRecord, clock: ClockRecord) {
  if (clock.end !== walk.now && clock.start !== walk.now) return;
  const half = ((clock.end - clock.start) * TICK) / 2;
  gas.energy = Math.max(gas.energy + gas.energyRate * half, 0);
}

/** Applies half a step of heating from compression and shocks, alongside the half kicks. */
export function heatGas(world: World) {
  walk.now = world.get(Time)!.now;
  world.query(Gas, Clock).each(heat);
}

/** The step limit for a particle whose sound speed or speed just jumped, so it stays stable. */
export function stepForKick(smoothing: number, signal: number) {
  return (COURANT * smoothing) / signal;
}

/** Ends a gas particle's step sooner, taking back the heating its first half step assumed. */
export function shortenGasStep(world: World, entity: Entity, duration: number) {
  const cut = shortenStep(world, entity, duration);
  if (cut === 0) return;
  const gas = entity.get(Gas)!;
  entity.set(Gas, { ...gas, energy: Math.max(gas.energy - (gas.energyRate * cut) / 2, 0) });
}
