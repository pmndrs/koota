import { system } from 'koota';
import { Time } from '../time/traits';
import { Scale, ScaleSpring } from './traits';

export const updateScaleSpring = system((world) => {
  const { delta } = world.get(Time)!;
  world.query(ScaleSpring, Scale).each((spring, scale) => {
    const displacement = scale.value - spring.target;
    // Damping is a fraction of critical damping for a unit mass.
    const damping = spring.damping * 2 * Math.sqrt(spring.stiffness);
    const acceleration = -spring.stiffness * displacement - damping * spring.velocity;
    const velocity = spring.velocity + acceleration * delta;
    spring.velocity = velocity;
    scale.value += velocity * delta;
  });
});
