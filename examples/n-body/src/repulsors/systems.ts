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

    const radius = circle.radius;
    const radiusSq = radius * radius;
    const force = repulse.force;
    const { $0: rx, $1: ry } = position.xy;
    bodies.eachRow((bodyPosition, bodyVelocity, bodyMass, row) => {
      const dx = bodyPosition.xy[row * 2] - rx;
      const dy = bodyPosition.xy[row * 2 + 1] - ry;
      const distanceSquared = dx * dx + dy * dy;

      // Skip the repulsor itself (zero distance) and any body outside its blast radius.
      if (distanceSquared === 0 || distanceSquared >= radiusSq) return;

      const distance = Math.sqrt(distanceSquared);
      const forceMagnitude = (force * (radius - distance)) / radius;
      const scale = (forceMagnitude * delta) / (distance * bodyMass.value[row]);
      bodyVelocity.xy[row * 2] += dx * scale;
      bodyVelocity.xy[row * 2 + 1] += dy * scale;
    });
  });
}
