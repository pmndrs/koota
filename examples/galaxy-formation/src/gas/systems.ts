import { Global, R, type World } from 'koota';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { timeActions } from '../time/actions';
import { TICK, ticksFor } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { gather } from '../tree/order';
import { updateTree } from '../tree/pool';
import { withTree } from '../tree/view';
import { run } from '../workers/pool';
import { Workers } from '../workers/traits';
import { limitSteps } from './forces';
import { Gas, GasForce, GasParticle, GasStep } from './traits';
import { gasTree, linkSiblings, refreshReach } from './tree/build';
import { gasSources } from './tree/search';

/**
 * Updates the neighbor tree over all the gas, then finds the density of each particle whose step
 * ends now and adds pressure and viscous forces to the accelerations gravity set.
 */
export function updateGas(world: World) {
  const gas = world.query(Position, Velocity, Mass, Acceleration, Gas, Clock);
  const tree = gasTree(world);
  const full = timeActions(world).allActive(gas);
  const built = updateTree(tree, gas.select(R(Position)), full);

  withTree(tree, (view) => {
    if (built) linkSiblings(view);
    const { order, state, pointData } = view;
    tree.points.select(GasParticle, GasForce, GasStep).eachTable((p, forces, steps) => {
      const { step, limit: limits } = steps;
      gas
        .select(R(Velocity, Mass, Gas, Clock, Global(Time)))
        .eachTable((velocity, mass, gas, { start, end }, { now }, table) => {
          gather(order, table, mass.value, p.mass);
          gather(order, table, velocity.x, p.vx);
          gather(order, table, velocity.y, p.vy);
          gather(order, table, velocity.z, p.vz);
          gather(order, table, gas.smoothing, pointData.h);
          gather(order, table, gas.energy, p.energy);
          gather(order, table, gas.soundSpeed, p.sound);
          gather(order, table, gas.balsara, p.balsara);
          const { offset, count } = table;
          for (let j = offset; j < offset + count; j++) {
            const i = order.byTable[j];
            const row = order.sourceIndex[i] - offset;
            const density = gas.density[row];
            p.density[i] = density;
            p.term[i] = density > 0 ? gas.pressure[row] / (density * density) : 0;
            step[i] = end[row] === now ? 0 : (end[row] - start[row]) * TICK;
            limits[i] = Infinity;
          }
        });

      let count = 0;
      for (let i = 0; i < state.builtCount; i++) {
        if (order.sourceIndex[i] >= 0 && step[i] === 0) order.active[count++] = i;
      }
      const pool = world.get(Workers);
      const sources = gasSources(view);
      run(pool, { kind: 'density', sources, particles: p, active: order.active, count });
      refreshReach(view);
      run(pool, { kind: 'pairs', sources, particles: p, active: order.active, forces, count });

      limitSteps(view, forces, steps);

      gas
        .select(Gas, Velocity, Acceleration, Clock, R(Global(Time)))
        .eachTable((gas, velocity, acceleration, { end, limit }, { now }, { count, offset }) => {
          for (let row = 0; row < count; row++) {
            const i = order.pointIndex[offset + row];
            if (step[i] === 0) {
              gas.smoothing[row] = pointData.h[i];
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
