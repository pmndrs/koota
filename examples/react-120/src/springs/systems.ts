import type { World } from 'koota';
import { Time } from '../time/traits';
import { Scale, ScaleSpring } from './traits';

export function updateScaleSpring(world: World) {
  const { delta } = world.get(Time)!;
  world.query(ScaleSpring, Scale).eachRow((spring, scale, row) => {
    const displacement = scale.value[row] - spring.target[row];
    // Damping is a fraction of critical damping for a unit mass.
    const damping = spring.damping[row] * 2 * Math.sqrt(spring.stiffness[row]);
    const acceleration = -spring.stiffness[row] * displacement - damping * spring.velocity[row];
    const velocity = spring.velocity[row] + acceleration * delta;
    spring.velocity[row] = velocity;
    scale.value[row] += velocity * delta;
  });
}
