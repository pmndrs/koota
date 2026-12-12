import { R, type World } from 'koota';
import { Time } from '../time/traits';
import { SPEED } from './config';
import { Acceleration, Circle, Mass, Position, Velocity } from './traits';

export function updateGravity(world: World) {
  const bodies = world.query(Position, Velocity, Mass, Circle, Acceleration);
  const sources = bodies.select(R(Position, Mass));
  const { delta } = world.get(Time)!;

  bodies
    .select(R(Position), Velocity, Acceleration)
    .eachTable((position, velocity, acceleration, { count }) => {
      acceleration.x.fill(0, 0, count);
      acceleration.y.fill(0, 0, count);

      // Visit each pair of tables once. The inner loop only reads positions and masses.
      sources.eachTable((source, mass, table) => {
        const xy = source.xy;
        const masses = mass.value;
        for (let i = 0; i < count; i++) {
          const x = position.xy[i * 2];
          const y = position.xy[i * 2 + 1];
          let ax = 0;
          let ay = 0;
          for (let j = 0; j < table.count * 2; j += 2) {
            const dx = xy[j] - x;
            const dy = xy[j + 1] - y;
            const distanceSquared = Math.max(dx * dx + dy * dy, 10000);
            const strength = masses[j / 2] / (distanceSquared * Math.sqrt(distanceSquared));
            ax += dx * strength;
            ay += dy * strength;
          }
          acceleration.x[i] += ax;
          acceleration.y[i] += ay;
        }
      });

      for (let i = 0; i < count; i++) {
        velocity.xy[i * 2] += acceleration.x[i] * delta;
        velocity.xy[i * 2 + 1] += acceleration.y[i] * delta;
      }
    });
}

export function moveBodies(world: World) {
  const step = SPEED * world.get(Time)!.delta;
  world.query(Position, R(Velocity)).eachTable(({ xy: position }, { xy: velocity }, { count }) => {
    for (let i = 0; i < count * 2; i++) position[i] += velocity[i] * step;
  });
}
