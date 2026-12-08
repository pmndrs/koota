import { Global, R, type World } from 'koota';
import { Time } from '../time/traits';
import { Scale, ScaleSpring } from './traits';

export function updateScaleSpring(world: World) {
  world.query(ScaleSpring, Scale, R(Global(Time))).each((spring, scale, { delta }) => {
    const displacement = scale.value - spring.target;
    // Damping is a fraction of critical damping for a unit mass.
    const damping = spring.damping * 2 * Math.sqrt(spring.stiffness);
    const acceleration = -spring.stiffness * displacement - damping * spring.velocity;
    spring.velocity += acceleration * delta;
    scale.value += spring.velocity * delta;
  });
}
