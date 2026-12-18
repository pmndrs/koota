import {
  type Columns,
  createActions,
  createQuery,
  type Entity,
  Global,
  R,
  Self,
  type TraitRecord,
} from 'koota';
import { bodyActions } from '../bodies/actions';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { fitBounds } from '../tree/build';
import { slotOf } from '../tree/order';
import { updateTree } from '../tree/pool';
import { withTree } from '../tree/view';
import { soundSpeedOf } from '../units';
import { COURANT } from './config';
import { kernel, NEIGHBORS } from './kernel';
import { Gas, GasForce, GasParticle, GasStep } from './traits';
import { gasTree, linkSiblings, refreshReach } from './tree/build';
import { findEnough, gasSearch, gasSources, type GasView, type Search } from './tree/search';

export const gasBodies = createQuery(Position, Velocity, Mass, Acceleration, Gas, Clock);

export type Neighbor = { entity: Entity; dx: number; dy: number; dz: number; r: number };

type Give = (
  position: Readonly<TraitRecord<typeof Position>>,
  velocity: Readonly<TraitRecord<typeof Velocity>>,
  mass: number,
  metals: number
) => boolean;

// The solve returns the number of sleeping neighbors in the cut list.
type GasSolve = (
  view: GasView,
  particles: Columns<typeof GasParticle>,
  forces: Columns<typeof GasForce>,
  steps: Columns<typeof GasStep>,
  count: number
) => number;

export const gasActions = createActions((world) => {
  const bodies = world.query(gasBodies);
  const gases = world.query(Gas);
  // Mass, metal mass and momentum due to each leaf slot, and whether its particle is still gas.
  let gains = new Float64Array(0);
  let live = new Uint8Array(0);

  // Copy whole tables for the workers. Only the kernel radii and step limits go by leaf slot.
  function gatherParticles(
    { order, pointData }: GasView,
    particles: Columns<typeof GasParticle>,
    { step, limit: limits }: Columns<typeof GasStep>
  ) {
    let active = 0;
    const tables = bodies.select(R(Velocity, Mass, Gas, Clock, Global(Time))).tables();
    for (const [velocity, mass, gas, { start, end, limit }, { now }, { count }, offset] of tables) {
      particles.mass.set(mass.value.subarray(0, count), offset);
      particles.vx.set(velocity.x.subarray(0, count), offset);
      particles.vy.set(velocity.y.subarray(0, count), offset);
      particles.vz.set(velocity.z.subarray(0, count), offset);
      particles.sound.set(gas.soundSpeed.subarray(0, count), offset);
      particles.balsara.set(gas.balsara.subarray(0, count), offset);
      particles.density.set(gas.density.subarray(0, count), offset);

      for (let row = 0; row < count; row++) {
        const source = offset + row;
        const i = order.pointIndex[source];
        pointData.h[i] = gas.smoothing[row] > 0 ? gas.smoothing[row] : 0.5;
        if (end[row] === now) {
          order.active[active++] = i;
          limits[i] = limit[row];
          step[i] = 0;
          particles.energy[source] = gas.energy[row];
          continue;
        }
        // The density pass replaces these values only for active particles.
        const density = gas.density[row];
        particles.term[source] = density > 0 ? gas.pressure[row] / (density * density) : 0;
        limits[i] = step[i] = (end[row] - start[row]) * TICK;
      }
    }
    return active;
  }

  function applyForces(
    { order, pointData }: GasView,
    particles: Columns<typeof GasParticle>,
    forces: Columns<typeof GasForce>,
    steps: Columns<typeof GasStep>,
    count: number,
    cuts: number
  ) {
    const { active, entity, sourceIndex } = order;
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
        particle.smoothing[row] = pointData.h[i];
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
        shortenStep(entity[i], steps.limit[i]);
      }
    });
  }

  /**
   * Ends a particle's step sooner, which wakes it early. Its first half step of heating assumed
   * the longer step, so the part beyond the new end is taken back, as its kick is.
   */
  function shortenStep(entity: Entity, duration: number) {
    const cut = bodyActions(world).shortenStep(entity, duration);
    if (!cut) return;
    const gas = gases.get(entity);
    gas.energy = Math.max(gas.energy - (gas.energyRate * cut) / 2, 0);
  }

  /** Visit nearby gas in the last tree, skipping particles that have since left the gas. */
  function forEachNeighbor(
    { x, y, z }: Readonly<TraitRecord<typeof Position>>,
    visit: (entity: Entity, dx: number, dy: number, dz: number, radius: number) => void
  ) {
    withTree(gasTree(world), (view) => {
      const search = gasSearch(gasSources(view));
      const { entity } = view.order;
      const radius = findEnough(search, x, y, z, (i) => bodies.has(entity[i]));
      // A visitor can start another search on this thread.
      const slots = search.found.indices.slice(0, search.found.count);
      for (const i of slots) {
        visit(entity[i], search.x[i] - x, search.y[i] - y, search.z[i] - z, radius);
      }
    });
  }

  return {
    /** Refresh the gas tree and, when given a solver, apply its forces and step limits. */
    refreshTree(rebuild = false, solve?: GasSolve) {
      const tree = gasTree(world);
      const built = updateTree(tree, bodies.select(R(Position)), rebuild);
      withTree(tree, (view) => {
        fitBounds(view.state, view.points, view.order, view.nodes);
        if (built) linkSiblings(view);
        if (!solve) return;
        const scratch = tree.points.select(GasParticle, GasForce, GasStep);
        for (const [particles, forces, steps] of scratch.tables()) {
          const count = gatherParticles(view, particles, steps);
          // Sleeping kernels still move with their particles.
          if (!count) return refreshReach(view);
          const cuts = solve(view, particles, forces, steps, count);
          applyForces(view, particles, forces, steps, count, cuts);
        }
      });
    },

    forEachNeighbor,

    /** The gas nearest a point in the last tree, closest first, with where each lies from it. */
    nearest(position: Readonly<TraitRecord<typeof Position>>) {
      const neighbors: Neighbor[] = [];
      forEachNeighbor(position, (entity, dx, dy, dz) => {
        neighbors.push({ entity, dx, dy, dz, r: Math.hypot(dx, dy, dz) });
      });
      neighbors.sort((a, b) => a.r - b.r);
      neighbors.length = Math.min(neighbors.length, NEIGHBORS);
      return neighbors;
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
            bodies.select(Self).each((entity) => {
              const slot = slotOf(view, entity);
              if (slot >= 0) live[slot] = 1;
            });
          }

          const radius = findEnough(search, x, y, z, (i) => live[i] !== 0);
          const { indices, distances, count } = search.found;
          // Gas at the edge of the search gets a little, so the shares never all vanish
          let total = 0;
          for (let n = 0; n < count; n++) {
            distances[n] = kernel(distances[n], radius * 1.01);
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
        bodies.select(Velocity, Mass, Gas, Self).each((velocity, mass, gas, entity) => {
          const at = 5 * slotOf(view, entity);
          if (at < 0 || gains[at] === 0) return;
          const own = mass.value;
          const sum = own + gains[at];
          gas.metals = (gas.metals * own + gains[at + 1]) / sum;
          // What arrives keeps the motion it had, so momentum is conserved
          velocity.x = (velocity.x * own + gains[at + 2]) / sum;
          velocity.y = (velocity.y * own + gains[at + 3]) / sum;
          velocity.z = (velocity.z * own + gains[at + 4]) / sum;
          mass.value = sum;
        });
      });
    },

    shortenStep,

    /** Add energy per unit mass and shorten the step for the new sound speed. */
    heat(entity: Entity, rise: number) {
      const gas = gases.get(entity);
      gas.energy += rise;
      const sound = soundSpeedOf(gas.energy);
      shortenStep(entity, (COURANT * gas.smoothing) / sound);
    },
  };
});
