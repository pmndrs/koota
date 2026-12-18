import type { World } from 'koota';
import { CONSTANTS } from '../constants';
import { Time } from '../traits.rs';
import { bodyTraits } from './set-initial';

/** updateGravity with a tighter inner loop, as the best TS reference for the Rust system. */
export const updateGravityTight = ({ world }: { world: World }) => {
  const tables = world.query(...bodyTraits).tables();
  const { delta } = world.get(Time)!;
  const sticky = CONSTANTS.STICKY;

  for (let p = 0; p < tables.length; p++) {
    const { table } = tables[p];
    const [position, velocity, mass, , acceleration] = table.columns;
    const posX = position.x;
    const posY = position.y;
    const velX = velocity.x;
    const velY = velocity.y;
    const masses = mass.value;
    const accX = acceleration.x;
    const accY = acceleration.y;

    for (let a = 0; a < table.count; a++) {
      const x = posX[a];
      const y = posY[a];
      const bodyMass = masses[a];
      // Sums stay in locals instead of going through the acceleration column per pair.
      let sumX = 0;
      let sumY = 0;

      for (let q = 0; q < tables.length; q++) {
        const { table: other } = tables[q];
        const [target, , targetMass] = other.columns;
        const otherX = target.x;
        const otherY = target.y;
        const otherMass = targetMass.value;

        // A body is at distance zero from itself, so it adds nothing and needs no branch.
        for (let b = 0; b < other.count; b++) {
          const dx = otherX[b] - x;
          const dy = otherY[b] - y;
          let distanceSquared = dx * dx + dy * dy;
          if (distanceSquared < sticky) distanceSquared = sticky;
          // One division per pair instead of three.
          const scale = (bodyMass * otherMass[b]) / (distanceSquared * Math.sqrt(distanceSquared));
          sumX += dx * scale;
          sumY += dy * scale;
        }
      }

      accX[a] = sumX;
      accY[a] = sumY;
      velX[a] += (sumX * delta) / bodyMass;
      velY[a] += (sumY * delta) / bodyMass;
    }
  }
};
