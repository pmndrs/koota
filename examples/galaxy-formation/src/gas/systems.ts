import { R, type Entity, type World } from 'koota';
import { shortenStep } from '../bodies/motion';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { TICK, ticksFor } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { ADIABATIC_INDEX } from '../units';
import { kernel, kernelSlope, NEIGHBORS } from './kernel';
import { Gas, type GasColumns } from './traits';
import { addGas, found, findNear, gasTree, refreshReach, resizeGasTree, updateGasTree } from './tree';

// Monaghan 1997 artificial viscosity, which turns the kinetic energy of colliding flows into heat
// in shocks the way real gas does in a thin shock front
const VISCOSITY = 1;
// The share of the time a signal takes to cross a kernel that one step may last, from GADGET-2
const COURANT = 0.15;
// How many times longer than its neighbor's a particle's step may be. A particle on a long step
// would not notice a neighbor that a shock or a supernova just set moving, Saitoh & Makino 2009
const NEIGHBOR_RATIO = 4;

// What each particle brings to its pairs this step, by its place in the neighbor tree. A pair can
// span two tables, so the tables' columns are copied end to end here, and a particle's place is
// its row past the rows of the tables before it. Particles whose step has not ended bring what
// they had when it last did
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
  // The longest step a particle beside it allows one whose step has not ended, which then ends
  // sooner once the forces are done
  wake: new Float64Array(0),
};

function resizeParticles(size: number) {
  if (particles.mass.length >= size) return;
  for (const key of Object.keys(particles) as (keyof typeof particles)[]) {
    particles[key] = new Float64Array(size);
  }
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
 * viscosity belongs, from shear, where it would brake the disk's rotation, Balsara 1995. The
 * particle is at a row of the gas columns and at place i in the tree.
 */
function estimateDensity(gas: GasColumns, row: number, i: number) {
  const x = gasTree.x[i];
  const y = gasTree.y[i];
  const z = gasTree.z[i];
  let h = gas.smoothing[row];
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

  const energy = Math.max(gas.energy[row], 0);
  const pressure = (ADIABATIC_INDEX - 1) * density * energy;
  const sound = Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * energy);
  const shock = Math.abs(divergence) / density;
  const shear = Math.hypot(curlX, curlY, curlZ) / density;
  const balsara = shock / (shock + shear + (1e-4 * sound) / h);
  gas.smoothing[row] = h;
  gas.density[row] = density;
  gas.pressure[row] = pressure;
  gas.soundSpeed[row] = sound;
  gas.balsara[row] = balsara;

  gasTree.h[i] = h;
  particles.density[i] = density;
  particles.term[i] = pressure / (density * density);
  particles.sound[i] = sound;
  particles.balsara[i] = balsara;
}

// What the pairs of one particle add up to
const pairs = { x: 0, y: 0, z: 0, heating: 0, step: 0 };

/**
 * Sums the pressure and viscous forces from every particle that shares a kernel with the one at
 * place i, and the heating they do. Each pair's force is the same both ways, so when both
 * particles are active momentum is kept exactly. The step is limited to the time a sound wave or
 * shock takes to cross a fraction of the kernel, and neighbors on much longer steps are woken.
 */
function sumPairs(i: number) {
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

  pairs.x = ax;
  pairs.y = ay;
  pairs.z = az;
  pairs.heating = heating;
  pairs.step = Math.min((COURANT * h) / signal, p.limit[i]);

  // The search results still hold the neighbors
  const longest = NEIGHBOR_RATIO * pairs.step;
  for (let n = 0; n < count; n++) {
    const j = found.indices[n];
    if (p.step[j] === 0) p.limit[j] = Math.min(p.limit[j], longest);
    else if (p.step[j] > longest) p.wake[j] = Math.min(p.wake[j], longest);
  }
}

/**
 * Updates the neighbor tree over all the gas, then finds the density of each particle whose step
 * ends now and adds pressure and viscous forces to the accelerations gravity set.
 */
export function updateGas(world: World) {
  const gas = world.query(Position, Velocity, Mass, Acceleration, Gas, Clock);
  const { now } = world.get(Time)!;
  resizeGasTree(gas.length);
  resizeParticles(gasTree.x.length);
  const p = particles;

  let active = 0;
  gas
    .select(R(Position, Velocity, Mass, Gas, Clock))
    .eachTable((position, velocity, mass, gas, { start, end }, { count, entities }) => {
      const at = addGas(entities, position.x, position.y, position.z, gas.smoothing, count);
      let due = 0;
      for (let row = 0; row < count; row++) {
        const i = at + row;
        const density = gas.density[row];
        p.mass[i] = mass.value[row];
        p.vx[i] = velocity.x[row];
        p.vy[i] = velocity.y[row];
        p.vz[i] = velocity.z[row];
        p.density[i] = density;
        p.term[i] = density > 0 ? gas.pressure[row] / (density * density) : 0;
        p.sound[i] = gas.soundSpeed[row];
        p.balsara[i] = gas.balsara[row];
        p.step[i] = end[row] === now ? 0 : (end[row] - start[row]) * TICK;
        if (end[row] === now) due++;
        p.limit[i] = Infinity;
        p.wake[i] = Infinity;
      }
      active += due;
    });
  // The tree is built again when all the gas is active, and refit to where it moved between
  updateGasTree(active === gasTree.count);
  if (gasTree.count === 0) return;

  gas.select(Gas).eachTable((gas, { count, offset }) => {
    for (let row = 0; row < count; row++) {
      if (p.step[offset + row] === 0) estimateDensity(gas, row, offset + row);
    }
  });
  refreshReach();

  gas
    .select(Gas, Acceleration, Clock)
    .eachTable((gas, acceleration, { limit }, { count, offset }) => {
      for (let row = 0; row < count; row++) {
        if (p.step[offset + row] !== 0) continue;
        sumPairs(offset + row);
        acceleration.x[row] += pairs.x;
        acceleration.y[row] += pairs.y;
        acceleration.z[row] += pairs.z;
        gas.energyRate[row] = pairs.heating;
        limit[row] = Math.min(limit[row], pairs.step);
      }
    });

  gas
    .select(Gas, Velocity, R(Acceleration), Clock)
    .eachTable((gas, velocity, acceleration, { end, limit }, { count, offset }) => {
      for (let row = 0; row < count; row++) {
        const i = offset + row;
        // A particle that took its forces before a neighbor limited it still needs the limit
        if (p.step[i] === 0) {
          if (p.limit[i] < limit[row]) limit[row] = p.limit[i];
          continue;
        }
        if (p.wake[i] === Infinity) continue;

        // A woken particle ends its step sooner, as shortenGasStep does for one entity. The
        // half kick and half step of heating it began with assumed the longer step, so the
        // part of each beyond the new end is taken back
        limit[row] = Math.min(limit[row], p.wake[i]);
        const sooner = now + ticksFor(now, p.wake[i]);
        if (sooner >= end[row]) continue;
        const cut = (end[row] - sooner) * TICK;
        velocity.x[row] -= (acceleration.x[row] * cut) / 2;
        velocity.y[row] -= (acceleration.y[row] * cut) / 2;
        velocity.z[row] -= (acceleration.z[row] * cut) / 2;
        gas.energy[row] = Math.max(gas.energy[row] - (gas.energyRate[row] * cut) / 2, 0);
        end[row] = sooner;
      }
    });
}

/** Applies half a step of heating from compression and shocks, alongside the half kicks. */
export function heatGas(world: World) {
  const { now } = world.get(Time)!;
  world.query(Gas, R(Clock)).eachTable(({ energy, energyRate }, { start, end }, { count }) => {
    for (let row = 0; row < count; row++) {
      if (end[row] !== now && start[row] !== now) continue;
      const half = ((end[row] - start[row]) * TICK) / 2;
      energy[row] = Math.max(energy[row] + energyRate[row] * half, 0);
    }
  });
}

/** The step limit for a particle whose sound speed or speed just jumped, so it stays stable. */
export function stepForKick(smoothing: number, signal: number) {
  return (COURANT * smoothing) / signal;
}

/** Ends a gas particle's step sooner, taking back the heating its first half step assumed. */
export function shortenGasStep(world: World, entity: Entity, duration: number) {
  const cut = shortenStep(world, entity, duration);
  if (cut === 0) return;
  const { energy, energyRate } = entity.get(Gas)!;
  entity.set(Gas, { energy: Math.max(energy - (energyRate * cut) / 2, 0) });
}
