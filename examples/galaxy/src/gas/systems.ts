import { Global, R, type World } from 'koota';
import { bodyActions } from '../bodies/actions';
import { Acceleration } from '../bodies/traits';
import { timeActions } from '../time/actions';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { gasActions, gasBodies } from './actions';
import { limitSteps } from './forces';
import { Gas } from './traits';
import { refreshReach } from './tree/build';
import { gasSources } from './tree/search';

/** Solve density before pairs so each particle sees its neighbors' new kernel radii. */
export function updateGas(world: World) {
  const bodies = world.query(gasBodies);
  const full = timeActions(world).allActive(bodies);
  const { shortenStep } = bodyActions(world);

  gasActions(world).refreshTree(full, (view, particles, forces, steps, count) => {
    // Sleeping kernels still move with their particles.
    if (!count) return refreshReach(view);
    const { active, pointIndex } = view.order;
    const pool = world.get(Workers);
    const sources = gasSources(view);
    run(pool, { kind: 'density', sources, particles, active, count });
    refreshReach(view);
    run(pool, { kind: 'pairs', sources, particles, active, count, forces });
    limitSteps(view, forces, steps);

    bodies
      .select(Gas, Acceleration, Clock)
      .eachTable((gas, acceleration, clock, { entities, offset, count }) => {
        for (let row = 0; row < count; row++) {
          const source = offset + row;
          const i = pointIndex[source];
          const limit = steps.limit[i];
          if (steps.step[i] !== 0) {
            if (limit === Infinity) continue;
            const cut = shortenStep(entities[row], limit);
            if (cut) gas.energy[row] = Math.max(gas.energy[row] - (gas.energyRate[row] * cut) / 2, 0);
            continue;
          }

          gas.smoothing[row] = view.pointData.h[i];
          gas.density[row] = particles.density[source];
          gas.pressure[row] = particles.pressure[source];
          gas.soundSpeed[row] = particles.sound[source];
          gas.balsara[row] = particles.balsara[source];
          gas.energyRate[row] = forces.heating[i];
          acceleration.x[row] += forces.ax[i];
          acceleration.y[row] += forces.ay[i];
          acceleration.z[row] += forces.az[i];
          clock.limit[row] = Math.min(clock.limit[row], limit);
        }
      });
  });
}

/** Applies half a step of heating from compression and shocks, alongside the half kicks. */
export function heatGas(world: World) {
  world
    .query(Gas, R(Clock, Global(Time)))
    .eachTable(({ energy, energyRate }, { start, end }, { now }, { count }) => {
      for (let i = 0; i < count; i++) {
        if (end[i] !== now && start[i] !== now) continue;
        const half = ((end[i] - start[i]) * TICK) / 2;
        energy[i] = Math.max(energy[i] + energyRate[i] * half, 0);
      }
    });
}
