import type { World } from 'koota';
import { CONSTANTS } from '../constants';
import { Mass, Position } from '../traits';
import { Time } from '../traits/Time';
import { bodyTraits } from './setInitial';

// The body being pulled and the pull on it added up so far
const body = { x: 0, y: 0 };
const pull = { x: 0, y: 0 };

// Adds the pull of one source. It is declared once and reads the body from the objects above. A
// callback made for each body would read the body from its scope, and V8 then checks every
// column again at every row, which makes the walk several times slower.
function addPull(position: { x: number[]; y: number[] }, mass: { value: number[] }, row: number) {
  const dx = position.x[row] - body.x;
  const dy = position.y[row] - body.y;
  // A body is at no distance from itself, so its own pull comes to nothing
  const distanceSquared = Math.max(dx * dx + dy * dy, CONSTANTS.STICKY);
  const strength = mass.value[row] / (distanceSquared * Math.sqrt(distanceSquared));

  pull.x += dx * strength;
  pull.y += dy * strength;
}

export const updateGravity = ({ world }: { world: World }) => {
  const bodies = world.query(...bodyTraits);
  const sources = bodies.select(Position, Mass);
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
