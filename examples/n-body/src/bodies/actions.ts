import { createActions, Not } from 'koota';
import { BODY_COUNT, MAX_RADIUS, SPEED } from './config';
import { Acceleration, Circle, IsCentralMass, Mass, Position, Velocity } from './traits';

function randInRange(min: number, max: number) {
  return min + Math.random() * (max - min);
}

export const bodyActions = createActions((world) => ({
  initialize: () => {
    const center = world.spawn(
      Position,
      Velocity,
      Mass({ value: 12000 }),
      Circle({ radius: MAX_RADIUS / 1.5 }),
      Acceleration,
      IsCentralMass
    );
    const bodies = [center];
    for (let i = 1; i < BODY_COUNT; i++) {
      bodies.push(world.spawn(Position, Velocity, Mass, Circle, Acceleration));
    }

    const orbiters = world.query(Position, Velocity, Mass, Circle, Acceleration, Not(IsCentralMass));

    const baseMass = 0.1;
    const massVariation = 0.8;
    orbiters.each((position, velocity, mass, circle) => {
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
    return bodies;
  },
}));
