import type { World } from 'koota';
import { CONSTANTS } from '../constants';
import { Time } from '../traits.rs';
import { bodyTraits } from './set-initial';

export const updateGravity = ({ world }: { world: World }) => {
  const tables = world.query(...bodyTraits).tables();
  const { delta } = world.get(Time)!;

  for (const { table: currentTable } of tables) {
    const [position, velocity, mass, , acceleration] = currentTable.columns;
    const currentPosX = position.x;
    const currentPosY = position.y;
    const currentVelX = velocity.x;
    const currentVelY = velocity.y;
    const currentMass = mass.value;
    const currentAccX = acceleration.x;
    const currentAccY = acceleration.y;

    for (let currentOffset = 0; currentOffset < currentTable.count; currentOffset++) {
      const currentX = currentPosX[currentOffset];
      const currentY = currentPosY[currentOffset];
      const bodyMass = +currentMass[currentOffset];

      currentAccX[currentOffset] = 0;
      currentAccY[currentOffset] = 0;

      for (const { table: targetTable } of tables) {
        const [targetPosition, , targetBodyMass] = targetTable.columns;
        const targetPosX = targetPosition.x;
        const targetPosY = targetPosition.y;
        const targetMass = targetBodyMass.value;

        for (let targetOffset = 0; targetOffset < targetTable.count; targetOffset++) {
          if (currentTable === targetTable && currentOffset === targetOffset) {
            continue;
          }

          const dx = targetPosX[targetOffset] - currentX;
          const dy = targetPosY[targetOffset] - currentY;
          let distanceSquared = dx * dx + dy * dy;

          if (distanceSquared < CONSTANTS.STICKY) distanceSquared = CONSTANTS.STICKY;

          const distance = Math.sqrt(distanceSquared);
          const forceMagnitude = (bodyMass * +targetMass[targetOffset]) / distanceSquared;

          currentAccX[currentOffset] += (dx / distance) * forceMagnitude;
          currentAccY[currentOffset] += (dy / distance) * forceMagnitude;
        }
      }

      // Apply computed force to entity's velocity, adjusting for its mass
      currentVelX[currentOffset] += (currentAccX[currentOffset] * delta) / bodyMass;
      currentVelY[currentOffset] += (currentAccY[currentOffset] * delta) / bodyMass;
    }
  }
};
