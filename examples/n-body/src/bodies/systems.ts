import { Global, R, type World } from 'koota';
import { Time } from '../time/traits';
import { SPEED } from './config';
import { Acceleration, Circle, Mass, Position, Velocity } from './traits';

export function updateGravity(world: World) {
  const bodies = world.query(Position, Velocity, Mass, Circle, Acceleration);
  world.defer(() => {
    const tables = bodies.select(R(Position, Mass), Acceleration).tables();

    // A pair can update a later table before its turn.
    for (const [, , acceleration, { count }] of tables) {
      acceleration.x.fill(0, 0, count);
      acceleration.y.fill(0, 0, count);
    }

    for (let t = 0; t < tables.length; t++) {
      const [{ xy: a }, { value: massA }, accelerationA, tableA] = tables[t];
      for (let u = t; u < tables.length; u++) {
        const [{ xy: b }, { value: massB }, accelerationB, tableB] = tables[u];
        for (let i = 0; i < tableA.count; i++) {
          const x = a[i * 2];
          const y = a[i * 2 + 1];
          const mass = massA[i];
          let ax = accelerationA.x[i];
          let ay = accelerationA.y[i];

          for (let j = t === u ? i + 1 : 0; j < tableB.count; j++) {
            const dx = b[j * 2] - x;
            const dy = b[j * 2 + 1] - y;
            const distanceSquared = Math.max(dx * dx + dy * dy, 10000);
            const inverseCube = 1 / (distanceSquared * Math.sqrt(distanceSquared));
            const pullA = massB[j] * inverseCube;
            const pullB = mass * inverseCube;

            ax += dx * pullA;
            ay += dy * pullA;
            accelerationB.x[j] -= dx * pullB;
            accelerationB.y[j] -= dy * pullB;
          }

          accelerationA.x[i] = ax;
          accelerationA.y[i] = ay;
        }
      }
    }

    const motion = bodies.select(Velocity, R(Acceleration, Global(Time)));
    for (const [velocity, acceleration, { delta }, { count }] of motion.tables()) {
      for (let i = 0; i < count; i++) {
        velocity.xy[i * 2] += acceleration.x[i] * delta;
        velocity.xy[i * 2 + 1] += acceleration.y[i] * delta;
      }
    }
  });
}

export function moveBodies(world: World) {
  world.defer(() => {
    const tables = world.query(Position, R(Velocity, Global(Time))).tables();
    for (const [{ xy: position }, { xy: velocity }, { delta }, { count }] of tables) {
      const step = SPEED * delta;
      for (let i = 0; i < count * 2; i++) position[i] += velocity[i] * step;
    }
  });
}
