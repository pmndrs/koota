import { Global, R, type World } from 'koota';
import { Time } from '../time/traits';
import { SPEED } from './config';
import { Acceleration, Circle, Mass, Position, Velocity } from './traits';

// The body being pulled. Its x and y, then the pull on it added up so far
const pulled = new Float64Array(4);

// Adds the pull of one source. It is defined once and reads the body from the array above. A
// callback made for each body would read the body from its scope, and V8 then checks every
// column again at every row, which makes the walk four times slower.
function addPull(position: { x: number[]; y: number[] }, mass: { value: number[] }, row: number) {
  const dx = position.x[row] - pulled[0];
  const dy = position.y[row] - pulled[1];
  // A body is at no distance from itself, so its own pull comes to nothing
  const distanceSquared = Math.max(dx * dx + dy * dy, CONSTANTS.STICKY);
  const pull = mass.value[row] / (distanceSquared * Math.sqrt(distanceSquared));

  pulled[2] += dx * pull;
  pulled[3] += dy * pull;
}

export function updateGravity(world: World) {
  const bodies = world.query(Position, Velocity, Mass, Circle, Acceleration);
  const sources = bodies.select(Position, Mass);
  const { delta } = world.get(Time)!;

  bodies.eachRow((position, velocity, _mass, _circle, acceleration, row) => {
    pulled[0] = position.x[row];
    pulled[1] = position.y[row];
    pulled[2] = 0;
    pulled[3] = 0;

    sources.eachRow(addPull);

    // The body's own mass cancels out of the force it feels, so the sum is its acceleration
    acceleration.x[row] = pulled[2];
    acceleration.y[row] = pulled[3];
    velocity.x[row] += pulled[2] * delta;
    velocity.y[row] += pulled[3] * delta;
  });
};
