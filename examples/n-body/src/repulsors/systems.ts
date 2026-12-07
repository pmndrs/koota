import { Global, R, type World } from 'koota';
import { Circle, Mass, Position, Velocity } from '../bodies/traits';
import { Time } from '../time/traits';
import { Repulse } from './traits';

export function handleRepulse(world: World) {
  const repulsors = world.query(Repulse, R(Position), Circle, R(Global(Time)));
  if (repulsors.length === 0) return;

  const bodies = world.query(R(Position), Velocity, R(Mass));

  repulsors.each((repulse, position, circle, { delta }, entity) => {
    // Count down the delay
    if (repulse.delay > 0) repulse.delay -= delta;

    // Decay the circle radius by the explosion decay
    if (repulse.delay <= 0) {
      circle.radius -= circle.radius * repulse.decay * delta;
      repulse.force -= repulse.force * repulse.decay * delta;
    }

    if (circle.radius <= 5) {
      entity.destroy();
      return;
    }

    bodies.each((bodyPosition, bodyVelocity, bodyMass, bodyEntity) => {
      if (entity === bodyEntity) return;

      const dx = bodyPosition.x - position.x;
      const dy = bodyPosition.y - position.y;
      const distanceSquared = dx * dx + dy * dy;

      if (distanceSquared < circle.radius * circle.radius) {
        const distance = Math.sqrt(distanceSquared);
        const forceMagnitude = (repulse.force * (circle.radius - distance)) / circle.radius;
        const forceX = (dx / distance) * forceMagnitude;
        const forceY = (dy / distance) * forceMagnitude;

        bodyVelocity.x += (forceX * delta) / bodyMass.value;
        bodyVelocity.y += (forceY * delta) / bodyMass.value;
      }
    });
  });
}
