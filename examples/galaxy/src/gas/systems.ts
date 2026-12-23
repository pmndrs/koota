import { type Cursor, R, type ReadonlyCursor, system } from 'koota';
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
export const updateGas = system((world) => {
  const bodies = world.query(gasBodies);
  const full = timeActions(world).allActive(bodies);
  const gas = gasActions(world);

  gas.refreshTree(full, (view, particles, forces, steps, count) => {
    const { active } = view.order;
    const pool = world.get(Workers);
    const sources = gasSources(view);
    run(pool, { kind: 'density', sources, particles, active, count }, solveGas);
    refreshReach(view);
    run(pool, { kind: 'pairs', sources, particles, active, count, forces }, solveGas);
    return limitSteps(view, count, forces, steps);
  });
});

/** Applies half a step of heating from compression and shocks, alongside the half kicks. */
export const heatGas = system((world) => {
  world.query(Active, Gas, R(Clock)).each(heat);
});

function heat(gas: Cursor<typeof Gas>, { start, end }: ReadonlyCursor<typeof Clock>) {
  const half = ((end - start) * TICK) / 2;
  gas.energy = Math.max(gas.energy + gas.energyRate * half, 0);
}
