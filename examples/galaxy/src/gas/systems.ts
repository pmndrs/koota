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

  gasActions(world).refreshTree(full, (view, particles, forces, steps) => {
    const { active, pointIndex, sourceIndex } = view.order;
    let count = 0;
    for (let i = 0; i < view.state.builtCount; i++) {
      if (sourceIndex[i] >= 0 && steps.step[i] === 0) active[count++] = i;
    }

    const pool = world.get(Workers);
    const sources = gasSources(view);
    run(pool, { kind: 'density', sources, particles, active, count });
    refreshReach(view);
    run(pool, { kind: 'pairs', sources, particles, active, count, forces });
    limitSteps(view, forces, steps);

    bodies.select(Gas, Acceleration, Clock).each((gas, acceleration, clock, entity, row) => {
      const i = pointIndex[row];
      const limit = steps.limit[i];
      if (steps.step[i] !== 0) {
        if (limit === Infinity) return;
        const cut = shortenStep(entity, limit);
        if (cut) gas.energy = Math.max(gas.energy - (gas.energyRate * cut) / 2, 0);
        return;
      }

      gas.smoothing = view.pointData.h[i];
      gas.density = particles.density[i];
      gas.pressure = particles.pressure[i];
      gas.soundSpeed = particles.sound[i];
      gas.balsara = particles.balsara[i];
      gas.energyRate = forces.heating[i];
      acceleration.x += forces.ax[i];
      acceleration.y += forces.ay[i];
      acceleration.z += forces.az[i];
      clock.limit = Math.min(clock.limit, limit);
    });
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
