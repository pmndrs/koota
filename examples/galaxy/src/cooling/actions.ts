import { createActions, type Entity, R } from 'koota';
import { Gas } from '../gas/traits';
import { lastingEnergy } from './rates';

export const coolingActions = createActions((world) => {
  const gases = world.query(R(Gas));

  return {
    /** Energy per unit mass that lets the heated gas expand before it cools. */
    energyToExpand(neighbors: readonly Entity[], minimumTemperature: number) {
      const count = neighbors.length;
      if (count === 0) return 0;
      let density = 0;
      let smoothing = 0;
      let metals = 0;
      for (const entity of neighbors) {
        const particle = gases.get(entity);
        density += particle.density;
        smoothing += particle.smoothing;
        metals += particle.metals;
      }
      return lastingEnergy(density / count, smoothing / count, metals / count, minimumTemperature);
    },
  };
});
