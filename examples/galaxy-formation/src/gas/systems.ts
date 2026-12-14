import { Global, R, type World } from 'koota';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { copyColumn } from '../space/tree';
import { TICK, ticksFor } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { doubles, indices } from '../workers/buffers';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { limitSteps } from './forces';
import { NEIGHBOR_STRIDE } from './kernel';
import { Gas, GasForces, GasParticles, GasSteps } from './traits';
import { addGas, gasTree, refreshReach, resizeGasTree, updateGasTree } from './tree/build';
import { gasSources } from './tree/search';

/**
 * Updates the neighbor tree over all the gas, then finds the density of each particle whose step
 * ends now and adds pressure and viscous forces to the accelerations gravity set.
 */
export function updateGas(world: World) {
  const gas = world.query(Position, Velocity, Mass, Acceleration, Gas, Clock);
  const { now } = world.get(Time)!;
  const tree = gasTree(world);
  resizeGasTree(tree, gas.length);
  const { entity, points, spatial } = tree;
  const p = entity.get(GasParticles)!;
  const forces = entity.get(GasForces)!;
  const steps = entity.get(GasSteps)!;
  const size = points.x.length;
  if (p.mass.length < size) {
    for (const key of Object.keys(p) as (keyof typeof p)[]) p[key] = doubles(size);
    for (const key of ['ax', 'ay', 'az', 'heating', 'courant'] as const) forces[key] = doubles(size);
    forces.neighbors = indices(size * NEIGHBOR_STRIDE);
    steps.active = indices(size);
    steps.step = new Float64Array(size);
    steps.limit = new Float64Array(size);
  }
  const { step, limit: limits } = steps;

  let active = 0;
  gas
    .select(R(Position, Velocity, Mass, Gas, Clock))
    .eachTable((position, velocity, mass, gas, { start, end }, table) => {
      addGas(tree, position, gas, table);
      copyColumn(table, mass.value, p.mass);
      copyColumn(table, velocity.x, p.vx);
      copyColumn(table, velocity.y, p.vy);
      copyColumn(table, velocity.z, p.vz);
      copyColumn(table, gas.energy, p.energy);
      copyColumn(table, gas.density, p.density);
      copyColumn(table, gas.soundSpeed, p.sound);
      copyColumn(table, gas.balsara, p.balsara);
      const { count, offset } = table;
      limits.fill(Infinity, offset, offset + count);
      let due = 0;
      for (let row = 0; row < count; row++) {
        const i = offset + row;
        const density = gas.density[row];
        p.term[i] = density > 0 ? gas.pressure[row] / (density * density) : 0;
        step[i] = end[row] === now ? 0 : (end[row] - start[row]) * TICK;
        if (end[row] === now) due++;
      }
      active += due;
    });
  // The tree is built again when all the gas is active, and refit to where it moved between
  updateGasTree(tree, active === points.count, (view) => {
    // Search nearby targets together, regardless of which table owns them.
    let count = 0;
    for (let n = 0; n < spatial.builtCount; n++) {
      const i = spatial.order[n];
      if (i >= 0 && step[i] === 0) steps.active[count++] = i;
    }
    const pool = world.get(Workers);
    const sources = gasSources(view);
    run(pool, { kind: 'density', sources, particles: p, active: steps.active, count });
    refreshReach(view);
    run(pool, { kind: 'pairs', sources, particles: p, active: steps.active, forces, count });

    limitSteps(view, forces, steps);
  });

  gas
    .select(Gas, Velocity, Acceleration, Clock)
    .eachTable((gas, velocity, acceleration, { end, limit }, { count, offset }) => {
      for (let row = 0; row < count; row++) {
        const i = offset + row;
        if (step[i] === 0) {
          gas.smoothing[row] = tree.kernels.h[i];
          gas.density[row] = p.density[i];
          gas.pressure[row] = p.pressure[i];
          gas.soundSpeed[row] = p.sound[i];
          gas.balsara[row] = p.balsara[i];
          gas.energyRate[row] = forces.heating[i];
          acceleration.x[row] += forces.ax[i];
          acceleration.y[row] += forces.ay[i];
          acceleration.z[row] += forces.az[i];
          limit[row] = Math.min(limit[row], limits[i]);
          continue;
        }
        if (limits[i] === Infinity) continue;

        // A woken particle ends its step sooner. Undo the part of its first half kick and
        // heating that belongs to the discarded time.
        limit[row] = Math.min(limit[row], limits[i]);
        const sooner = now + ticksFor(now, limits[i]);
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
  world.query(Gas, R(Clock, Global(Time))).each((gas, { start, end }, { now }) => {
    if (end !== now && start !== now) return;
    const half = ((end - start) * TICK) / 2;
    gas.energy = Math.max(gas.energy + gas.energyRate * half, 0);
  });
}
