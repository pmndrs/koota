import { type Columns, type Cursor, R, type ReadonlyCursor, Row, type World } from 'koota';
import { bodyActions } from '../bodies/actions';
import { Acceleration } from '../bodies/traits';
import { timeActions } from '../time/actions';
import { TICK } from '../time/steps';
import { Active, Clock } from '../time/traits';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { gasActions, gasBodies } from './actions';
import { limitSteps } from './forces';
import { Gas, GasForce, GasParticle, GasStep } from './traits';
import { refreshReach } from './tree/build';
import { gasSources, type GasView } from './tree/search';

/** Solve density before pairs so each particle sees its neighbors' new kernel radii. */
export function updateGas(world: World) {
  const bodies = world.query(gasBodies);
  const full = timeActions(world).allActive(bodies);
  const { shortenStep } = bodyActions(world);

  gasActions(world).refreshTree(full, (view, particles, forces, steps, count) => {
    // Sleeping kernels still move with their particles.
    if (!count) return refreshReach(view);
    const { active } = view.order;
    const pool = world.get(Workers);
    const sources = gasSources(view);
    run(pool, { kind: 'density', sources, particles, active, count });
    refreshReach(view);
    run(pool, { kind: 'pairs', sources, particles, active, count, forces });
    const cuts = limitSteps(view, forces, steps);

    // A sleeping neighbor whose step was shortened wakes early.
    const sleeping = bodies.select(Gas);
    for (let n = 0; n < cuts; n++) {
      const i = steps.cut[n];
      const body = view.order.entity[i];
      const cut = shortenStep(body, steps.limit[i]);
      if (!cut) continue;
      const gas = sleeping.get(body);
      gas.energy = Math.max(gas.energy - (gas.energyRate * cut) / 2, 0);
    }

    // The workers were handed whole tables back to back, so a row is found there by where its
    // table starts.
    const starts: number[] = [];
    for (const [, { id }, offset] of sleeping.tables()) starts[id] = offset;
    writeBack(world, view, particles, forces, steps, starts);
  });
}

/** Hands the active particles what the workers solved for them. */
function writeBack(
  world: World,
  view: GasView,
  particles: Columns<typeof GasParticle>,
  forces: Columns<typeof GasForce>,
  steps: Columns<typeof GasStep>,
  starts: number[]
) {
  world.query(Active, Gas, Acceleration, Clock, Row).each((gas, acceleration, clock, row) => {
    const source = starts[row.table.id] + row.index;
    const i = view.order.pointIndex[source];
    gas.smoothing = view.pointData.h[i];
    gas.density = particles.density[source];
    gas.pressure = particles.pressure[source];
    gas.soundSpeed = particles.sound[source];
    gas.balsara = particles.balsara[source];
    gas.energyRate = forces.heating[i];
    acceleration.x += forces.ax[i];
    acceleration.y += forces.ay[i];
    acceleration.z += forces.az[i];
    clock.limit = Math.min(clock.limit, steps.limit[i]);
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
