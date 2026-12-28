import { system, type Columns, type Table, type World } from 'koota';
import { Time } from '../time/traits';
import { SPEED } from './config';
import { Body, Orbiters } from './traits';

// Gravity, movement and blasts operate on the same columns for every kind of body.
export function bodyTables(world: World) {
  const tables = world
    .query(Body)
    .tables()
    .map(({ table }) => table);
  world.query(Orbiters).each((orbiters) => tables.push(orbiters));
  return tables;
}

// Each pair contributes to both bodies. Within a table the second row starts after the first.
function attract(a: Table<Columns<typeof Body>>, b: Table<Columns<typeof Body>>) {
  const { position, mass, acceleration } = a.columns;
  const { position: other, mass: otherMass, acceleration: otherAcceleration } = b.columns;
  const same = a === b;
  const count = b.count;
  for (let i = 0; i < a.count; i++) {
    const x = position[i * 2];
    const y = position[i * 2 + 1];
    const ownMass = mass[i];
    let sumX = acceleration[i * 2];
    let sumY = acceleration[i * 2 + 1];

    for (let j = same ? i + 1 : 0; j < count; j++) {
      const dx = other[j * 2] - x;
      const dy = other[j * 2 + 1] - y;
      const distanceSquared = Math.max(dx * dx + dy * dy, 10000);
      const inverseCube = 1 / (distanceSquared * Math.sqrt(distanceSquared));
      const pullA = otherMass[j] * inverseCube;
      const pullB = ownMass * inverseCube;

      sumX += dx * pullA;
      sumY += dy * pullA;
      otherAcceleration[j * 2] -= dx * pullB;
      otherAcceleration[j * 2 + 1] -= dy * pullB;
    }

    acceleration[i * 2] = sumX;
    acceleration[i * 2 + 1] = sumY;
  }
}

export const updateGravity = system((world) => {
  const tables = bodyTables(world);
  const { delta } = world.get(Time)!;

  // A pair can update a later table before its turn.
  for (const { columns, count } of tables) {
    columns.acceleration.fill(0, 0, count * 2);
  }

  for (let t = 0; t < tables.length; t++) {
    const table = tables[t];
    for (let u = t; u < tables.length; u++) attract(table, tables[u]);

    const { velocity, acceleration } = table.columns;
    for (let i = 0; i < table.count * 2; i++) velocity[i] += acceleration[i] * delta;
  }
});

export const moveBodies = system((world) => {
  const step = SPEED * world.get(Time)!.delta;
  for (const {
    columns: { position, velocity },
    count,
  } of bodyTables(world)) {
    for (let i = 0; i < count * 2; i++) position[i] += velocity[i] * step;
  }
});
