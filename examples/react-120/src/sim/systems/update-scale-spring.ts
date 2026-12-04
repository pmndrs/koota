import { Global, R, type World } from 'koota';
import { Scale, ScaleSpring, Time } from '../traits';

export function updateScaleSpring(world: World) {
  world.query(ScaleSpring, Scale, R(Global(Time))).each((spring, scale, { delta }) => {
    // Classic damped spring toward target using normalized damping ratio
    const displacement = spring.current - spring.target;
    const stiffness = spring.stiffness;

    const cCrit = 2 * Math.sqrt(stiffness); // mass = 1
    const damping = spring.damping * cCrit;

    const accel = -stiffness * displacement - damping * spring.velocity;

    spring.velocity += accel * delta;
    spring.current += spring.velocity * delta;

    scale.value = spring.current;
  });
}
