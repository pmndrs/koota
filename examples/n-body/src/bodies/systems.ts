import { Global, R, system } from 'koota';
import { Time } from '../time/traits';
import { GRAVITY } from './config';
import { Mass, Position, Velocity } from './traits';

// Two bodies pull on each other, so one visit to a pair covers both. Skipping the pairs already
// visited takes rows by index, which is what tables are for.
export const applyGravity = system((world) => {
  const strength = GRAVITY * world.get(Time)!.delta;
  const tables = world.query(R(Position, Mass), Velocity).tables();

  for (const { table, offset } of tables) {
    const [position, mass, velocity] = table.columns;

    for (let i = 0; i < table.count; i++) {
      let sumX = 0;
      let sumY = 0;

      for (const { table: others, offset: othersOffset } of tables) {
        const [otherPosition, otherMass, otherVelocity] = others.columns;

        // Start at the next body. The earlier ones have already met this one.
        for (let j = Math.max(0, offset + i + 1 - othersOffset); j < others.count; j++) {
          const dx = otherPosition.x[j] - position.x[i];
          const dy = otherPosition.y[j] - position.y[i];
          // Bodies closer than 100 units pull as if they were 100 apart, which keeps the pull finite.
          const distanceSquared = Math.max(dx * dx + dy * dy, 100 * 100);
          const pull = strength / (distanceSquared * Math.sqrt(distanceSquared));

          sumX += dx * pull * otherMass.value[j];
          sumY += dy * pull * otherMass.value[j];
          otherVelocity.x[j] -= dx * pull * mass.value[i];
          otherVelocity.y[j] -= dy * pull * mass.value[i];
        }
      }

      velocity.x[i] += sumX;
      velocity.y[i] += sumY;
    }
  }
});

export const moveBodies = system((world) => {
  world.query(Position, R(Velocity, Global(Time))).each((position, velocity, { delta }) => {
    position.x += velocity.x * delta;
    position.y += velocity.y * delta;
  });
});
