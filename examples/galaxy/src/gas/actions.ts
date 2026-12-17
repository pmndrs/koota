import {
  type Columns,
  createActions,
  createQuery,
  type Entity,
  getEntityId,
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

export type Neighbor = { entity: Entity; dx: number; dy: number; dz: number; r: number };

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
  count: number,
  starts: readonly number[]
) => void;

export const gasActions = createActions((world) => {
  const bodies = world.query(gasBodies);
  const gases = world.query(Gas);
  // Mass, metal mass and momentum due to each leaf slot, and whether its particle is still gas.
  let gains = new Float64Array(0);
  let live = new Uint8Array(0);
  // Where each body table begins in the worker inputs, by table id.
  const starts: number[] = [];

  // The leaf slot a body was given when the tree was built, or -1 for a body that is not in it.
  function slotOf({ state, order }: GasView, body: Entity) {
    const slot = state.pointById[getEntityId(body)];
    return slot < state.builtCount && order.entity[slot] === body ? slot : -1;
  }

  // Copy whole tables for the workers. Only the kernel radii and step limits go by leaf slot.
  function gatherParticles(
    { order, pointData }: GasView,
    particles: Columns<typeof GasParticle>,
    { step, limit: limits }: Columns<typeof GasStep>
  ) {
    let active = 0;
    const tables = bodies.select(R(Velocity, Mass, Gas, Clock, Global(Time))).tables();
    for (const [velocity, mass, gas, { start, end }, { now }, { id, count }, offset] of tables) {
      starts[id] = offset;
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
    }
    return active;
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
    findAround(gasTree(world), x, y, z, NEIGHBORS, 0.5, (entity, dx, dy, dz, radius) => {
      if (bodies.has(entity)) visit(entity, dx, dy, dz, radius);
    });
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
        const scratch = tree.points.select(GasParticle, GasForce, GasStep);
        for (const [particles, forces, steps] of scratch.tables()) {
          const count = gatherParticles(view, particles, steps);
          solve(view, particles, forces, steps, count, starts);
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
      const sound = Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * gas.energy);
      shortenStep(entity, (COURANT * gas.smoothing) / sound);
    },
  };
});
