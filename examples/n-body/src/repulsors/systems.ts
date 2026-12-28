import { Global, R, Self, system } from 'koota';
import { Circle, Mass, Position, Velocity } from '../bodies/traits';
import { Time } from '../time/traits';
import { Repulse } from './traits';

export const handleRepulse = system((world) => {
  const repulsors = world.query(Repulse, R(Position), Circle, R(Global(Time)), Self);
  if (repulsors.length === 0) return;

  // Destroys wait until the walk of repulsors ends, so the tables stay good for all of it.
  const bodies = world.query(R(Position), Velocity, R(Mass)).tables();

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
    for (const { table } of bodies) {
      const [{ xy: bodyPosition }, { xy: bodyVelocity }, { value: bodyMass }] = table.columns;
      for (let row = 0; row < table.count; row++) {
        const dx = bodyPosition[row * 2] - rx;
        const dy = bodyPosition[row * 2 + 1] - ry;
        const distanceSquared = dx * dx + dy * dy;

        // Skip the repulsor itself (zero distance) and any body outside its blast radius.
        if (distanceSquared === 0 || distanceSquared >= radiusSq) continue;

        const distance = Math.sqrt(distanceSquared);
        const forceMagnitude = (force * (radius - distance)) / radius;
        const scale = (forceMagnitude * delta) / (distance * bodyMass[row]);
        bodyVelocity[row * 2] += dx * scale;
        bodyVelocity[row * 2 + 1] += dy * scale;
      }
    }
  });
});
