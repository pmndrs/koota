import { createActions } from 'koota';
import { BODY_COUNT, MAX_RADIUS, SPEED } from './config';
import { bodyTraits, IsCentralMass } from './traits';

function randInRange(min: number, max: number) {
  return min + Math.random() * (max - min);
}

export const bodyActions = createActions((world) => ({
  initializeBodies: () => {
    world.spawn(...bodyTraits).add(IsCentralMass);
    for (let i = 1; i < BODY_COUNT; i++) {
      world.spawn(...bodyTraits);
    }

    const bodies = world.query(...bodyTraits);
    const centralMasses = world.query(...bodyTraits, IsCentralMass);

    const baseMass = 0.1;
    const massVariation = 0.8;
    bodies.each((position, velocity, mass, circle) => {
      // Random positions
      position.x = randInRange(-4000, 4000);
      position.y = randInRange(-100, 100);
      mass.value = baseMass + randInRange(0, massVariation);

      // Calculate velocity for a stable orbit, assuming a circular orbit logic
      if (position.x !== 0 || position.y !== 0) {
        const radius = Math.sqrt(position.x ** 2 + position.y ** 2);
        const normX = position.x / radius;
        const normY = position.y / radius;

        // Perpendicular vector for circular orbit
        const vecRotX = -normY;
        const vecRotY = normX;

        const v = Math.sqrt(12000 / radius / mass.value / SPEED);
        velocity.x = vecRotX * v;
        velocity.y = vecRotY * v;
      }

      // Set circle radius based on mass
      circle.radius = MAX_RADIUS * (mass.value / (baseMass + massVariation)) + 1;
    });

    // Set the central mass properties.
    centralMasses.each((position, velocity, mass, circle) => {
      position.x = 0;
      position.y = 0;

      velocity.x = 0;
      velocity.y = 0;

      mass.value = 12000;

      circle.radius = MAX_RADIUS / 1.5;
    });
  },
}));
