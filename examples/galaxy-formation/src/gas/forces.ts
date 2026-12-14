import type { TraitRecord } from 'koota';
import { ADIABATIC_INDEX } from '../units';
import { COURANT, NEIGHBOR_RATIO, VISCOSITY } from './config';
import { kernel, kernelSlope, NEIGHBORS, NEIGHBOR_STRIDE } from './kernel';
import type { GasForces, GasParticles, GasSteps } from './traits';
import { findNear, gasSearch, type gasSources, type GasView, type Search } from './tree/search';

type Particles = TraitRecord<typeof GasParticles>;
type Forces = TraitRecord<typeof GasForces>;

export type GasWork = {
  sources: ReturnType<typeof gasSources>;
  particles: Particles;
  count: number;
  active: Int32Array;
} & ({ kind: 'density' } | { kind: 'pairs'; forces: Forces });

const found = { indices: new Int32Array(0), distances: new Float64Array(0), count: 0 };

export function solveGas(work: GasWork, start: number, end: number) {
  const { sources, particles, active } = work;
  if (found.indices.length < sources.x.length) {
    found.indices = new Int32Array(sources.x.length);
    found.distances = new Float64Array(sources.x.length);
  }
  const tree = { ...sources, found };
  for (let n = start; n < end; n++) {
    const i = active[n];
    if (work.kind === 'density') estimateDensity(tree, particles, i);
    else sumPairs(tree, particles, work.forces, i);
  }
}

/** Sums the kernel over the gathered neighbors, as the number of neighbors a radius holds. */
function neighborsWithin({ distances, count }: Search['found'], h: number) {
  let sum = 0;
  for (let n = 0; n < count; n++) sum += kernel(distances[n], h);
  return ((4 * Math.PI) / 3) * h * h * h * sum;
}

/**
 * Finds the kernel radius that holds the target number of neighbors, then sums the density and
 * the divergence and curl of the velocity over them. The divergence and curl tell shocks, where
 * viscosity belongs, from shear, where it would brake the disk's rotation, Balsara 1995. The
 * particle is at place i in the tree.
 */
function estimateDensity(gasTree: Search, particles: Particles, i: number) {
  const x = gasTree.x[i];
  const y = gasTree.y[i];
  const z = gasTree.z[i];
  let h = gasTree.h[i];
  let reach = 0;
  for (let iteration = 0; iteration < 12; iteration++) {
    if (h > reach) {
      // Most radii barely change. Only gather a full growth step ahead after a miss.
      reach = h * (iteration === 0 ? 1.02 : 1.25);
      findNear(gasTree, x, y, z, reach);
    }
    const held = neighborsWithin(gasTree.found, h);
    if (Math.abs(held - NEIGHBORS) < 1) break;
    h *= Math.min(1.25, Math.max(0.8, Math.cbrt(NEIGHBORS / held)));
  }
  if (h > reach) findNear(gasTree, x, y, z, h);

  const { distances, indices, count } = gasTree.found;
  let density = 0;
  let divergence = 0;
  let curlX = 0;
  let curlY = 0;
  let curlZ = 0;
  for (let n = 0; n < count; n++) {
    const r = distances[n];
    if (r >= h) continue;
    const j = indices[n];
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

  const energy = Math.max(particles.energy[i], 0);
  const pressure = (ADIABATIC_INDEX - 1) * density * energy;
  const sound = Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * energy);
  const shock = Math.abs(divergence) / density;
  const shear = Math.hypot(curlX, curlY, curlZ) / density;
  const balsara = shock / (shock + shear + (1e-4 * sound) / h);
  particles.pressure[i] = pressure;
  gasTree.h[i] = h;
  particles.density[i] = density;
  particles.term[i] = pressure / (density * density);
  particles.sound[i] = sound;
  particles.balsara[i] = balsara;
}

/**
 * Sums the pressure and viscous forces from every particle that shares a kernel with the one at
 * place i, and the heating they do. Each pair's force is the same both ways, so when both
 * particles are active momentum is kept exactly. The step is limited to the time a sound wave or
 * shock takes to cross a fraction of the kernel, and neighbors on much longer steps are woken.
 */
function sumPairs(gasTree: Search, p: Particles, forces: Forces, i: number) {
  const x = gasTree.x[i];
  const y = gasTree.y[i];
  const z = gasTree.z[i];
  const h = gasTree.h[i];
  const count = findNear(gasTree, x, y, z, h, true);
  const { distances, indices } = gasTree.found;
  const vx = p.vx[i];
  const vy = p.vy[i];
  const vz = p.vz[i];
  const density = p.density[i];
  const term = p.term[i];
  const sound = p.sound[i];
  const balsara = p.balsara[i];
  let ax = 0;
  let ay = 0;
  let az = 0;
  let heating = 0;
  let signal = sound;

  for (let n = 0; n < count; n++) {
    const j = indices[n];
    const r = distances[n];
    if (r === 0) continue;
    const dx = x - gasTree.x[j];
    const dy = y - gasTree.y[j];
    const dz = z - gasTree.z[j];

    const slopeI = kernelSlope(r, h);
    const slopeJ = kernelSlope(r, gasTree.h[j]);
    // The closing speed along the line between them, negative when they approach
    const closing = ((vx - p.vx[j]) * dx + (vy - p.vy[j]) * dy + (vz - p.vz[j]) * dz) / r;

    let viscosity = 0;
    if (closing < 0) {
      const pairSignal = sound + p.sound[j] - 3 * closing;
      signal = Math.max(signal, pairSignal);
      const meanDensity = (density + p.density[j]) / 2;
      const switchOn = (balsara + p.balsara[j]) / 2;
      viscosity = (((-VISCOSITY / 2) * pairSignal * closing) / meanDensity) * switchOn;
    }

    const meanSlope = (slopeI + slopeJ) / 2;
    const pressure = term * slopeI;
    const viscous = viscosity * meanSlope;
    const force = (p.mass[j] * (pressure + p.term[j] * slopeJ + viscous)) / r;
    ax -= force * dx;
    ay -= force * dy;
    az -= force * dz;
    heating += p.mass[j] * (pressure + viscous / 2) * closing;
  }

  forces.ax[i] = ax;
  forces.ay[i] = ay;
  forces.az[i] = az;
  forces.heating[i] = heating;
  forces.courant[i] = (COURANT * h) / signal;

  const at = i * NEIGHBOR_STRIDE;
  forces.neighbors[at] = count;
  if (count < NEIGHBOR_STRIDE) {
    for (let n = 0; n < count; n++) forces.neighbors[at + 1 + n] = indices[n];
  }
}

/** Propagate limits in table order so later neighbors see the limits from earlier ones. */
export function limitSteps(
  tree: GasView,
  forces: Forces,
  { step, limit: limits }: TraitRecord<typeof GasSteps>
) {
  const search = gasSearch(tree);
  for (let i = 0; i < tree.points.count; i++) {
    if (step[i] !== 0) continue;
    limits[i] = Math.min(forces.courant[i], limits[i]);
    const longest = NEIGHBOR_RATIO * limits[i];
    const at = i * NEIGHBOR_STRIDE;
    const length = forces.neighbors[at];
    let indices = forces.neighbors;
    let start = at + 1;
    if (length >= NEIGHBOR_STRIDE) {
      findNear(search, search.x[i], search.y[i], search.z[i], search.h[i], true);
      indices = search.found.indices;
      start = 0;
    }
    for (let n = start; n < start + length; n++) {
      const j = indices[n];
      if (step[j] === 0 || longest < step[j]) limits[j] = Math.min(limits[j], longest);
    }
  }
}
