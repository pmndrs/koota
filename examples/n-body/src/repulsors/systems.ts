import { Global, R, Self, system } from 'koota';
import { Circle, Mass, Position, Velocity } from '../bodies/traits';
import { Time } from '../time/traits';
import { Repulsor } from './traits';

// A repulsor keeps its strength for a moment, then shrinks until it is gone.
export const fadeRepulsors = system((world) => {
  world.query(Repulsor, Circle, R(Global(Time)), Self).each((repulsor, circle, { delta }, entity) => {
    repulsor.delay -= delta;
    if (repulsor.delay > 0) return;

    const left = 1 - repulsor.decay * delta;
    repulsor.force *= left;
    circle.radius *= left;
    if (circle.radius <= 5) entity.destroy();
  });
});

// Bodies inside a repulsor are pushed away from its center, hardest in the middle.
export const repulseBodies = system((world) => {
  const bodies = world.query(Velocity, R(Position, Mass, Global(Time)));

  world.query(R(Repulsor, Position, Circle)).each((repulsor, center, circle) => {
    bodies.each((velocity, position, mass, { delta }) => {
      const dx = position.x - center.x;
      const dy = position.y - center.y;
      const distance = Math.hypot(dx, dy);
      // The repulsor itself is at no distance.
      if (distance === 0 || distance >= circle.radius) return;

      const push = (repulsor.force * (1 - distance / circle.radius) * delta) / mass.value;
      velocity.x += (dx / distance) * push;
      velocity.y += (dy / distance) * push;
    });
  });
});
