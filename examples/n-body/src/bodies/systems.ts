import { Global, R, system } from 'koota';
import { Time } from '../time/traits';
import { SPEED } from './config';
import { Acceleration, Circle, Mass, Position, Velocity } from './traits';

export const updateGravity = system((world) => {
  const tables = world
    .query(Position, Velocity, Mass, Circle, Acceleration)
    .select(R(Position, Mass), Acceleration, Velocity, R(Global(Time)))
    .tables();

  // A pair can update a later table before its turn.
  for (const { table } of tables) {
    const [, , acceleration] = table.columns;
    acceleration.x.fill(0, 0, table.count);
    acceleration.y.fill(0, 0, table.count);
  }

  for (let t = 0; t < tables.length; t++) {
    const { table, globals } = tables[t];
    const [{ xy: a }, { value: massA }, accelerationA, { xy: velocity }] = table.columns;
    const [{ delta }] = globals;
    const count = table.count;
    for (let i = 0; i < count; i++) {
      const x = a[i * 2];
      const y = a[i * 2 + 1];
      const mass = massA[i];
      let ax = accelerationA.x[i];
      let ay = accelerationA.y[i];

      // Earlier pairs have already added their pull to this body.
      for (let u = t; u < tables.length; u++) {
        const other = tables[u].table;
        const b = other.columns[0].xy;
        const massB = other.columns[1].value;
        const accelerationB = other.columns[2];
        const countB = other.count;
        for (let j = t === u ? i + 1 : 0; j < countB; j++) {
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
      }

      accelerationA.x[i] = ax;
      accelerationA.y[i] = ay;
      velocity[i * 2] += ax * delta;
      velocity[i * 2 + 1] += ay * delta;
    }
  }
});

export const moveBodies = system((world) => {
  const tables = world.query(Position, R(Velocity, Global(Time))).tables();
  for (const { table, globals } of tables) {
    const [{ xy: position }, { xy: velocity }] = table.columns;
    const [{ delta }] = globals;
    const step = SPEED * delta;
    for (let i = 0; i < table.count * 2; i++) position[i] += velocity[i] * step;
  }
});
