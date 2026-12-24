import type { Columns } from 'koota';
import { pressureOf, soundSpeedOf } from '../units';
import { COURANT, NEIGHBOR_RATIO, VISCOSITY } from './config';
import { kernel, kernelSlope, NEIGHBORS } from './kernel';
import type { GasForce, GasParticle, GasStep } from './traits';
import { findNear, gasSearch, gasSources, type GasView, type Search } from './tree/search';

type Particles = Columns<typeof GasParticle>;
type Forces = Columns<typeof GasForce>;

export type GasWork = {
  sources: ReturnType<typeof gasSources>;
  particles: Particles;
  count: number;
  active: Int32Array;
} & ({ kind: 'density' } | { kind: 'pairs'; forces: Forces });

export function solveGas(work: GasWork, start: number, end: number) {
  const { sources, particles, active } = work;
  const tree = gasSearch(sources);
  if (work.kind === 'density') {
    for (let n = start; n < end; n++) estimateDensity(tree, particles, active[n]);
    return;
  }

  // Each active point owns a slice by its index in the work list, independent of which
  // thread claims it. Keep slices close together when only a few points are active.
  const stride = Math.min(8 * NEIGHBORS, Math.floor(work.forces.neighbors.length / work.count));
  for (let n = start; n < end; n++) {
    sumPairs(tree, particles, work.forces, active[n], n * stride, stride);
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
 * https://doi.org/10.1016/S0021-9991(95)90221-X
 */
function estimateDensity(gasTree: Search, particles: Particles, i: number) {
  const row = gasTree.sourceIndex[i];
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
    // In a sparse population even the whole cloud may not fill one kernel.
    if (
      gasTree.pointCount < NEIGHBORS &&
      held < NEIGHBORS &&
      gasTree.found.count === gasTree.pointCount
    )
      break;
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
    const near = gasTree.sourceIndex[j];
    const m = particles.mass[near];
    density += m * kernel(r, h);
    if (r === 0) continue;

    const dx = x - gasTree.x[j];
    const dy = y - gasTree.y[j];
    const dz = z - gasTree.z[j];
    const vx = particles.vx[row] - particles.vx[near];
    const vy = particles.vy[row] - particles.vy[near];
    const vz = particles.vz[row] - particles.vz[near];
    const slope = (m * kernelSlope(r, h)) / r;
    divergence -= slope * (vx * dx + vy * dy + vz * dz);
    curlX -= slope * (vy * dz - vz * dy);
    curlY -= slope * (vz * dx - vx * dz);
    curlZ -= slope * (vx * dy - vy * dx);
  }

  const energy = Math.max(particles.energy[row], 0);
  const pressure = pressureOf(density, energy);
  const sound = soundSpeedOf(energy);
  const shock = Math.abs(divergence) / density;
  const shear = Math.hypot(curlX, curlY, curlZ) / density;
  const balsara = shock > 0 ? shock / (shock + shear + (1e-4 * sound) / h) : 0;
  particles.pressure[row] = pressure;
  gasTree.h[i] = h;
  particles.density[row] = density;
  particles.term[row] = pressure / (density * density);
  particles.sound[row] = sound;
  particles.balsara[row] = balsara;
}

/**
 * Sums the pressure and viscous forces from every particle that shares a kernel with the one at
 * place i, and the heating they do. Each pair's force is the same both ways, so when both
 * particles are active momentum is kept exactly. The step is limited to the time a sound wave or
 * shock takes to cross a fraction of the kernel, and neighbors on much longer steps are woken.
 */
function sumPairs(
  gasTree: Search,
  p: Particles,
  forces: Forces,
  i: number,
  at: number,
  stride: number
) {
  const row = gasTree.sourceIndex[i];
  const x = gasTree.x[i];
  const y = gasTree.y[i];
  const z = gasTree.z[i];
  const h = gasTree.h[i];
  const count = findNear(gasTree, x, y, z, h, true);
  const { distances, indices } = gasTree.found;
  const vx = p.vx[row];
  const vy = p.vy[row];
  const vz = p.vz[row];
  const density = p.density[row];
  const term = p.term[row];
  const sound = p.sound[row];
  const balsara = p.balsara[row];
  let ax = 0;
  let ay = 0;
  let az = 0;
  let heating = 0;
  let signal = sound;

  for (let n = 0; n < count; n++) {
    const j = indices[n];
    const r = distances[n];
    if (r === 0) continue;
    const near = gasTree.sourceIndex[j];
    const dx = x - gasTree.x[j];
    const dy = y - gasTree.y[j];
    const dz = z - gasTree.z[j];

    const slopeI = kernelSlope(r, h);
    const slopeJ = kernelSlope(r, gasTree.h[j]);
    // The closing speed along the line between them, negative when they approach
    const closing = ((vx - p.vx[near]) * dx + (vy - p.vy[near]) * dy + (vz - p.vz[near]) * dz) / r;

    let viscosity = 0;
    if (closing < 0) {
      const pairSignal = sound + p.sound[near] - 3 * closing;
      signal = Math.max(signal, pairSignal);
      const meanDensity = (density + p.density[near]) / 2;
      const switchOn = (balsara + p.balsara[near]) / 2;
      viscosity = (((-VISCOSITY / 2) * pairSignal * closing) / meanDensity) * switchOn;
    }

    const meanSlope = (slopeI + slopeJ) / 2;
    const pressure = term * slopeI;
    const viscous = viscosity * meanSlope;
    const force = (p.mass[near] * (pressure + p.term[near] * slopeJ + viscous)) / r;
    ax -= force * dx;
    ay -= force * dy;
    az -= force * dz;
    heating += p.mass[near] * (pressure + viscous / 2) * closing;
  }

  forces.ax[i] = ax;
  forces.ay[i] = ay;
  forces.az[i] = az;
  forces.heating[i] = heating;
  forces.courant[i] = (COURANT * h) / signal;

  if (count >= stride) {
    forces.neighborStart[i] = -1;
    return;
  }
  forces.neighborStart[i] = at;
  forces.neighbors[at] = count;
  for (let n = 0; n < count; n++) forces.neighbors[at + 1 + n] = indices[n];
}

/**
 * Revisit active particles whose limit dropped so the tighter bound reaches their neighbors
 * in any table order. Sleeping neighbors only need one entry in the list of cuts.
 */
export function limitSteps(
  tree: GasView,
  count: number,
  forces: Forces,
  { step, limit: limits, cut }: Columns<typeof GasStep>
) {
  const search = gasSearch(gasSources(tree));
  const { active } = tree.order;
  for (let n = 0; n < count; n++) {
    const i = active[n];
    limits[i] = Math.min(limits[i], forces.courant[i]);
  }

  const revisit: number[] = [];
  let cuts = 0;
  for (let row = 0; row < count || revisit.length; row++) {
    const i = row < count ? active[row] : revisit.pop()!;
    const longest = NEIGHBOR_RATIO * limits[i];
    const at = forces.neighborStart[i];
    let length: number;
    let indices = forces.neighbors;
    let start = at + 1;
    if (at < 0) {
      // An unusually crowded neighborhood did not fit. Repeat just this search.
      length = findNear(search, search.x[i], search.y[i], search.z[i], search.h[i], true);
      indices = search.found.indices;
      start = 0;
    } else length = indices[at];
    for (let n = start; n < start + length; n++) {
      const j = indices[n];
      if (longest < limits[j]) {
        if (step[j] === 0) revisit.push(j);
        else if (limits[j] === step[j]) cut[cuts++] = j;
        limits[j] = longest;
      }
    }
  }
  return cuts;
}
