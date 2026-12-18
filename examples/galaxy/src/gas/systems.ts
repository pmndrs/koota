import { type Cursor, R, type ReadonlyCursor, type World } from 'koota';
import { Acceleration } from '../bodies/traits';
import { timeActions } from '../time/actions';
import { TICK } from '../time/steps';
import { Active, Clock } from '../time/traits';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { gasActions, gasBodies } from './actions';
import { limitSteps, solveGas } from './forces';
import { Gas } from './traits';
import { refreshReach } from './tree/build';
import { gasSources } from './tree/search';

/** Solve density before pairs so each particle sees its neighbors' new kernel radii. */
export function updateGas(world: World) {
  const bodies = world.query(gasBodies);
  const full = timeActions(world).allActive(bodies);
  const gas = gasActions(world);

  gas.refreshTree(full, (view, particles, forces, steps, count) => {
    // Sleeping kernels still move with their particles.
    if (!count) return refreshReach(view);
    const { active, entity, sourceIndex } = view.order;
    const pool = world.get(Workers);
    const sources = gasSources(view);
    run(pool, { kind: 'density', sources, particles, active, count }, solveGas);
    refreshReach(view);
    run(pool, { kind: 'pairs', sources, particles, active, count, forces }, solveGas);
    const cuts = limitSteps(view, count, forces, steps);

    // Active slots follow the same table order as the worker input columns.
    const output = bodies.select(Gas, Acceleration, Clock);
    let n = 0;
    for (const [particle, acceleration, clock, table, offset] of output.tables()) {
      while (n < count) {
        const i = active[n];
        const source = sourceIndex[i];
        const row = source - offset;
        if (row >= table.count) break;
        n++;
        particle.smoothing[row] = view.pointData.h[i];
        particle.density[row] = particles.density[source];
        particle.pressure[row] = particles.pressure[source];
        particle.soundSpeed[row] = particles.sound[source];
        particle.balsara[row] = particles.balsara[source];
        particle.energyRate[row] = forces.heating[i];
        acceleration.x[row] += forces.ax[i];
        acceleration.y[row] += forces.ay[i];
        acceleration.z[row] += forces.az[i];
        clock.limit[row] = steps.limit[i];
      }
    }

    // Rung hooks may move a body between tables. Finish all writes before they run.
    if (!cuts) return;
    world.defer(() => {
      for (let n = 0; n < cuts; n++) {
        const i = steps.cut[n];
        gas.shortenStep(entity[i], steps.limit[i]);
      }
    });
  });
}

/** Applies half a step of heating from compression and shocks, alongside the half kicks. */
export function heatGas(world: World) {
  world.query(Active, Gas, R(Clock)).each(heat);
}

function heat(gas: Cursor<typeof Gas>, { start, end }: ReadonlyCursor<typeof Clock>) {
  const half = ((end - start) * TICK) / 2;
  gas.energy = Math.max(gas.energy + gas.energyRate * half, 0);
}
