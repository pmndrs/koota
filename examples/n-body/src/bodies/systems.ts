import { R, type World } from 'koota';
import { Time } from '../time/traits';
import { SPEED } from './config';
import { Acceleration, Circle, Mass, Position, Velocity } from './traits';

// The body being pulled and the pull on it added up so far
const body = { x: 0, y: 0 };
const pull = { x: 0, y: 0 };

// Adds the pull of one source. It is declared once and reads the body from the objects above. A
// callback made for each body would read the body from its scope, and V8 then checks every
// column again at every row, which makes the walk several times slower.
function addPull(position: { x: number[]; y: number[] }, mass: { value: number[] }, row: number) {
  const dx = position.x[row] - body.x;
  const dy = position.y[row] - body.y;
  // A body is at no distance from itself, so its own pull comes to nothing
  const distanceSquared = Math.max(dx * dx + dy * dy, 10000);
  const strength = mass.value[row] / (distanceSquared * Math.sqrt(distanceSquared));

  pull.x += dx * strength;
  pull.y += dy * strength;
}

export function updateGravity(world: World) {
  const bodies = world.query(Position, Velocity, Mass, Circle, Acceleration);
  const sources = bodies.select(Position, Mass);
  const { delta } = world.get(Time)!;

  bodies.eachRow((position, velocity, _mass, _circle, acceleration, row) => {
    body.x = position.x[row];
    body.y = position.y[row];
    pull.x = 0;
    pull.y = 0;

    sources.eachRow(addPull);

    // The body's own mass cancels out of the force it feels, so the sum is its acceleration
    acceleration.x[row] = pull.x;
    acceleration.y[row] = pull.y;
    velocity.x[row] += pull.x * delta;
    velocity.y[row] += pull.y * delta;
  });
}

export function moveBodies(world: World) {
  const { delta } = world.get(Time)!;
  world.query(Position, R(Velocity)).eachRow((position, velocity, row) => {
    position.x[row] += SPEED * velocity.x[row] * delta;
    position.y[row] += SPEED * velocity.y[row] * delta;
  });
}
