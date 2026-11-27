import type { World } from 'koota';
import { CONSTANTS } from '../constants';
import { Time } from '../traits/Time';
import { bodyTraits } from './setInitial';

export const updateGravity = ({ world }: { world: World }) => {
  const pages = world.query(...bodyTraits).getPages();
  const { delta } = world.get(Time)!;

  for (const currentPage of pages) {
    const [position, velocity, mass, , acceleration] = currentPage.stores;
    const [positionRows, velocityRows, massRows, , accelerationRows] = currentPage.indices;
    const currentPosX = position.x;
    const currentPosY = position.y;
    const currentVelX = velocity.x;
    const currentVelY = velocity.y;
    const currentMass = mass.value;
    const currentAccX = acceleration.x;
    const currentAccY = acceleration.y;

    for (let currentIndex = 0; currentIndex < currentPage.entities.length; currentIndex++) {
      const positionRow = positionRows[currentIndex];
      const velocityRow = velocityRows[currentIndex];
      const accelerationRow = accelerationRows[currentIndex];
      const currentX = currentPosX[positionRow];
      const currentY = currentPosY[positionRow];
      const bodyMass = +currentMass[massRows[currentIndex]];

      currentAccX[accelerationRow] = 0;
      currentAccY[accelerationRow] = 0;

      for (const targetPage of pages) {
        const [targetPosition, , targetBodyMass] = targetPage.stores;
        const [targetPositionRows, , targetMassRows] = targetPage.indices;
        const targetPosX = targetPosition.x;
        const targetPosY = targetPosition.y;
        const targetMass = targetBodyMass.value;

        for (let targetIndex = 0; targetIndex < targetPage.entities.length; targetIndex++) {
          const targetOffset = targetPositionRows[targetIndex];

          if (currentPage === targetPage && currentIndex === targetIndex) {
            continue;
          }

          const dx = targetPosX[targetOffset] - currentX;
          const dy = targetPosY[targetOffset] - currentY;
          let distanceSquared = dx * dx + dy * dy;

          if (distanceSquared < CONSTANTS.STICKY) distanceSquared = CONSTANTS.STICKY;

          const distance = Math.sqrt(distanceSquared);
          const forceMagnitude =
            (bodyMass * +targetMass[targetMassRows[targetIndex]]) / distanceSquared;

          currentAccX[accelerationRow] += (dx / distance) * forceMagnitude;
          currentAccY[accelerationRow] += (dy / distance) * forceMagnitude;
        }
      }

      // Apply computed force to entity's velocity, adjusting for its mass
      currentVelX[velocityRow] += (currentAccX[accelerationRow] * delta) / bodyMass;
      currentVelY[velocityRow] += (currentAccY[accelerationRow] * delta) / bodyMass;
    }
  }
};
