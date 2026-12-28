import { Global, R, Self, system } from 'koota';
import { bodyTables } from '../bodies/systems';
import { Body } from '../bodies/traits';
import { Time } from '../time/traits';
import { Repulse } from './traits';

export const handleRepulse = system((world) => {
  const repulsors = world.query(Repulse, Body, R(Global(Time)), Self);
  if (repulsors.length === 0) return;

  // Destroys wait until the walk of repulsors ends, so the tables stay good for all of it.
  const bodies = bodyTables(world);

  repulsors.each((repulse, body, { delta }, entity) => {
    // Count down the delay
    if (repulse.delay > 0) repulse.delay -= delta;

    // Decay the circle radius by the explosion decay
    if (repulse.delay <= 0) {
      body.radius -= body.radius * repulse.decay * delta;
      repulse.force -= repulse.force * repulse.decay * delta;
    }

    if (body.radius <= 5) {
      entity.destroy();
      return;
    }

    const radius = body.radius;
    const radiusSq = radius * radius;
    const force = repulse.force;
    const { $0: rx, $1: ry } = body.position;
    for (const {
      columns: { position, velocity, mass },
      count,
    } of bodies) {
      for (let row = 0; row < count; row++) {
        const dx = position[row * 2] - rx;
        const dy = position[row * 2 + 1] - ry;
        const distanceSquared = dx * dx + dy * dy;

        // Skip the repulsor itself (zero distance) and any body outside its blast radius.
        if (distanceSquared === 0 || distanceSquared >= radiusSq) continue;

        const distance = Math.sqrt(distanceSquared);
        const forceMagnitude = (force * (radius - distance)) / radius;
        const scale = (forceMagnitude * delta) / (distance * mass[row]);
        velocity[row * 2] += dx * scale;
        velocity[row * 2 + 1] += dy * scale;
      }
    }
  });
});
