import {
  type Columns,
  createActions,
  createQuery,
  type Entity,
  getEntityId,
  Global,
  R,
  type TraitRecord,
} from 'koota';
import { bodyActions } from '../bodies/actions';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { fitBounds } from '../tree/build';
import { updateTree } from '../tree/pool';
import { withTree } from '../tree/view';
import { ADIABATIC_INDEX } from '../units';
import { COURANT } from './config';
import { kernel, NEIGHBORS } from './kernel';
import { Gas, GasForce, GasParticle, GasStep } from './traits';
import { gasTree, linkSiblings } from './tree/build';
import {
  findAround,
  findEnough,
  gasSearch,
  gasSources,
  type GasView,
  type Search,
} from './tree/search';

export const gasBodies = createQuery(Position, Velocity, Mass, Acceleration, Gas, Clock);

type Give = (
  position: Readonly<TraitRecord<typeof Position>>,
  velocity: Readonly<TraitRecord<typeof Velocity>>,
  mass: number,
  metals: number
) => boolean;

type GasSolve = (
  view: GasView,
  particles: Columns<typeof GasParticle>,
  forces: Columns<typeof GasForce>,
  steps: Columns<typeof GasStep>,
  count: number
) => void;

export const gasActions = createActions((world) => {
  const bodies = world.query(gasBodies);
  // Mass, metal mass and momentum due to each leaf slot, and whether its particle is still gas.
  let gains = new Float64Array(0);
  let live = new Uint8Array(0);

  // The leaf slot a body was given when the tree was built, or -1 for a body that is not in it.
  function slotOf({ state, order }: GasView, body: Entity) {
    const slot = state.pointById[getEntityId(body)];
    return slot < state.builtCount && order.entity[slot] === body ? slot : -1;
  }

  // Copy whole tables for the workers. Only the kernel radii and step limits need leaf order.
  function gatherParticles(
    { order, pointData }: GasView,
    particles: Columns<typeof GasParticle>,
    { step, limit: limits }: Columns<typeof GasStep>
  ) {
    let active = 0;
    bodies
      .select(R(Velocity, Mass, Gas, Clock, Global(Time)))
      .eachTable((velocity, mass, gas, { start, end }, { now }, { offset, count }) => {
        particles.mass.set(mass.value.subarray(0, count), offset);
        particles.vx.set(velocity.x.subarray(0, count), offset);
        particles.vy.set(velocity.y.subarray(0, count), offset);
        particles.vz.set(velocity.z.subarray(0, count), offset);
        particles.sound.set(gas.soundSpeed.subarray(0, count), offset);
        particles.balsara.set(gas.balsara.subarray(0, count), offset);
        particles.density.set(gas.density.subarray(0, count), offset);

        for (let j = offset; j < offset + count; j++) {
          const i = order.byTable[j];
          const source = order.sourceIndex[i];
          const row = source - offset;
          pointData.h[i] = gas.smoothing[row];
          limits[i] = Infinity;
          if (end[row] === now) {
            order.active[active++] = i;
            step[i] = 0;
            particles.energy[source] = gas.energy[row];
            continue;
          }
          // The density pass replaces these values only for active particles.
          const density = gas.density[row];
          particles.term[source] = density > 0 ? gas.pressure[row] / (density * density) : 0;
          step[i] = (end[row] - start[row]) * TICK;
        }
      });
    return active;
  }

  return {
    /** Refresh positions for neighbor searches and lend the columns to a force solve. */
    refreshTree(rebuild = false, solve?: GasSolve) {
      const tree = gasTree(world);
      const built = updateTree(tree, bodies.select(R(Position)), rebuild);
      withTree(tree, (view) => {
        fitBounds(view.state, view.points, view.order, view.nodes);
        if (built) linkSiblings(view);
        if (!solve) return;
        tree.points.select(GasParticle, GasForce, GasStep).eachTable((particles, forces, steps) => {
          const count = gatherParticles(view, particles, steps);
          solve(view, particles, forces, steps, count);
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

    /**
     * Lends a function that shares mass among the gas near a point by the kernel the gas is
     * smoothed with, along with the metal mass in it and the momentum it carries at a velocity. It
     * returns false when no gas is in reach. Shares add up by leaf slot in the last tree, and
     * each particle that gained any is written once after the visit.
     */
    absorb(visit: (give: Give) => void) {
      withTree(gasTree(world), (view) => {
        let search: Search | undefined;

        visit(({ x, y, z }, velocity, mass, metals) => {
          if (!search) {
            search = gasSearch(gasSources(view));
            if (live.length < view.state.builtCount) {
              gains = new Float64Array(5 * view.state.builtCount);
              live = new Uint8Array(view.state.builtCount);
            }
            gains.fill(0);
            live.fill(0);
            // Particles that left the gas after the tree was built take no share.
            bodies.select(R(Mass)).eachTable((_, { entities, count }) => {
              for (let row = 0; row < count; row++) {
                const slot = slotOf(view, entities[row]);
                if (slot >= 0) live[slot] = 1;
              }
            });
          }

          const reach = Math.min(NEIGHBORS, view.state.count);
          const radius = findEnough(search, x, y, z, reach, 0.5);
          const { indices, distances, count } = search.found;
          // Gas at the edge of the search gets a little, so the shares never all vanish
          let total = 0;
          for (let n = 0; n < count; n++) {
            distances[n] = live[indices[n]] * kernel(distances[n], radius * 1.01);
            total += distances[n];
          }
          if (total === 0) return false;

          for (let n = 0; n < count; n++) {
            const share = distances[n] / total;
            const gained = mass * share;
            const at = 5 * indices[n];
            gains[at] += gained;
            gains[at + 1] += metals * share;
            gains[at + 2] += velocity.x * gained;
            gains[at + 3] += velocity.y * gained;
            gains[at + 4] += velocity.z * gained;
          }
          return true;
        });
        if (!search) return;

        // Gas can move between tables after the tree is built. Follow its entity.
        bodies.select(Velocity, Mass, Gas).eachTable((velocity, mass, gas, { entities, count }) => {
          for (let row = 0; row < count; row++) {
            const at = 5 * slotOf(view, entities[row]);
            if (at < 0 || gains[at] === 0) continue;
            const own = mass.value[row];
            const sum = own + gains[at];
            gas.metals[row] = (gas.metals[row] * own + gains[at + 1]) / sum;
            // What arrives keeps the motion it had, so momentum is conserved
            velocity.x[row] = (velocity.x[row] * own + gains[at + 2]) / sum;
            velocity.y[row] = (velocity.y[row] * own + gains[at + 3]) / sum;
            velocity.z[row] = (velocity.z[row] * own + gains[at + 4]) / sum;
            mass.value[row] = sum;
          }
        });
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
