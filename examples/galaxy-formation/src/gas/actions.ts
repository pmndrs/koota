import {
  type Columns,
  createActions,
  createQuery,
  type Entity,
  Global,
  R,
  type TraitRecord,
} from 'koota';
import { bodyActions } from '../bodies/actions';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { gather } from '../tree/order';
import { updateTree } from '../tree/pool';
import { withTree } from '../tree/view';
import { ADIABATIC_INDEX } from '../units';
import { COURANT } from './config';
import { NEIGHBORS } from './kernel';
import { Gas, GasForce, GasParticle, GasStep } from './traits';
import { gasTree, linkSiblings } from './tree/build';
import { findAround, type GasView } from './tree/search';

export const gasBodies = createQuery(Position, Velocity, Mass, Acceleration, Gas, Clock);

type GasSolve = (
  view: GasView,
  particles: Columns<typeof GasParticle>,
  forces: Columns<typeof GasForce>,
  steps: Columns<typeof GasStep>
) => void;

export const gasActions = createActions((world) => {
  const bodies = world.query(gasBodies);

  // Gather one column at a time in leaf order, including the last state of sleeping particles.
  function gatherParticles(
    { order, pointData }: GasView,
    particles: Columns<typeof GasParticle>,
    { step, limit: limits }: Columns<typeof GasStep>
  ) {
    bodies
      .select(R(Velocity, Mass, Gas, Clock, Global(Time)))
      .eachTable((velocity, mass, gas, { start, end }, { now }, table) => {
        gather(order, table, mass.value, particles.mass);
        gather(order, table, velocity.x, particles.vx);
        gather(order, table, velocity.y, particles.vy);
        gather(order, table, velocity.z, particles.vz);
        gather(order, table, gas.smoothing, pointData.h);
        gather(order, table, gas.energy, particles.energy);
        gather(order, table, gas.soundSpeed, particles.sound);
        gather(order, table, gas.balsara, particles.balsara);
        const { offset, count } = table;
        for (let j = offset; j < offset + count; j++) {
          const i = order.byTable[j];
          const row = order.sourceIndex[i] - offset;
          const density = gas.density[row];
          particles.density[i] = density;
          particles.term[i] = density > 0 ? gas.pressure[row] / (density * density) : 0;
          step[i] = end[row] === now ? 0 : (end[row] - start[row]) * TICK;
          limits[i] = Infinity;
        }
      });
  }

  return {
    /** Refresh positions for neighbor searches and lend the columns to a force solve. */
    refreshTree(rebuild = false, solve?: GasSolve) {
      const tree = gasTree(world);
      const built = updateTree(tree, bodies.select(R(Position)), rebuild);
      withTree(tree, (view) => {
        if (built) linkSiblings(view);
        if (!solve) return;
        tree.points.select(GasParticle, GasForce, GasStep).eachTable((particles, forces, steps) => {
          gatherParticles(view, particles, steps);
          solve(view, particles, forces, steps);
        });
      });
    },

    /** Visit nearby gas in the last tree, skipping particles that have since left the gas. */
    forEachNeighbor(
      { x, y, z }: Readonly<TraitRecord<typeof Position>>,
      visit: (entity: Entity, dx: number, dy: number, dz: number, radius: number) => void
    ) {
      findAround(gasTree(world), x, y, z, NEIGHBORS, 0.5, (entity, dx, dy, dz, radius) => {
        if (bodies.has(entity)) visit(entity, dx, dy, dz, radius);
      });
    },

    /** Add energy per unit mass and shorten the step for the new sound speed. */
    heat(entity: Entity, rise: number) {
      const gas = entity.get(Gas)!;
      const energy = gas.energy + rise;
      const sound = Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * energy);
      const cut = bodyActions(world).shortenStep(entity, (COURANT * gas.smoothing) / sound);
      // Undo the part of the first half step of heating beyond the new end.
      entity.set(Gas, { energy: Math.max(energy - (gas.energyRate * cut) / 2, 0) });
    },
  };
});
