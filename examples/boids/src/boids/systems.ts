import { Global, R, type World } from 'koota';
import { vec3 } from 'math';
import { Pointer } from '../input/traits';
import { NeighborOf } from '../neighbors/traits';
import { Time } from '../time/traits';
import { flockSettings } from './config';
import { Acceleration, FlockBounds, Position, Velocity } from './traits';

export function applyCohesion(world: World) {
  const positions = world.query(Position);
  const center = vec3.create();

  world
    .query(Acceleration, R(Position), NeighborOf('*'))
    .each(({ value: acceleration }, { value: position }, neighbors) => {
      vec3.zero(center);
      const neighborPosition = Position.record();
      for (const neighbor of neighbors) {
        vec3.add(center, center, positions.get(neighbor, neighborPosition).value);
      }
      vec3.scale(center, center, 1 / neighbors.length);
      vec3.subtract(center, center, position);
      vec3.scaleAndAdd(acceleration, acceleration, center, flockSettings.cohesion);
    });
}

export function applySeparation(world: World) {
  const positions = world.query(Position);
  const offset = vec3.create();
  const { personalSpace, separation } = flockSettings;

  world
    .query(Acceleration, R(Position), NeighborOf('*'))
    .each(({ value: acceleration }, { value: position }, neighbors, entity) => {
      const neighborPosition = Position.record();
      for (const neighbor of neighbors) {
        vec3.subtract(offset, position, positions.get(neighbor, neighborPosition).value);
        const distance = vec3.length(offset);
        if (distance >= personalSpace) continue;
        if (distance === 0) {
          // Coincident neighbors have no direction between them. Give the pair opposite nudges.
          acceleration[0] += entity < neighbor ? -separation : separation;
        } else {
          const strength = separation * (1 - distance / personalSpace);
          vec3.scaleAndAdd(acceleration, acceleration, offset, strength / distance);
        }
      }
    });
}

export function applyAlignment(world: World) {
  const velocities = world.query(Velocity);
  const mean = vec3.create();

  world
    .query(Acceleration, R(Velocity), NeighborOf('*'))
    .each(({ value: acceleration }, { value: velocity }, neighbors) => {
      vec3.zero(mean);
      const neighborVelocity = Velocity.record();
      for (const neighbor of neighbors) {
        vec3.add(mean, mean, velocities.get(neighbor, neighborVelocity).value);
      }
      vec3.scale(mean, mean, 1 / neighbors.length);
      vec3.subtract(mean, mean, velocity);
      vec3.scaleAndAdd(acceleration, acceleration, mean, flockSettings.alignment);
    });
}

export function followAirCurrents(world: World) {
  const time = world.get(Time)!.current / 1000;
  world.query(Acceleration, R(Position)).each(({ value: acceleration }, { value: [x, y] }) => {
    acceleration[0] += 2.5 * Math.cos(y / 30 + time * 0.2);
    acceleration[1] += 2.5 * Math.sin(x / 30 - time * 0.2);
  });
}

export function avoidEdges(world: World) {
  const turn = vec3.create();
  world
    .query(Acceleration, R(Position, Velocity, Global(FlockBounds)))
    .each(({ value: acceleration }, { value: position }, { value: velocity }, { radius }) => {
      const speed = vec3.length(velocity);
      const distance = vec3.length(position);
      // Start turning with 1.3 seconds of flight left before the edge.
      const margin = distance + speed * 1.3 - radius;
      if (margin <= 0 || speed === 0 || distance === 0) return;

      const outward = vec3.dot(position, velocity);
      // Release the turn once the bird is headed back across the flock.
      if (outward < -0.55 * distance * speed) return;

      // Steer sideways to keep forward speed through the turn.
      vec3.scaleAndAdd(turn, position, velocity, -outward / (speed * speed));
      if (vec3.squaredLength(turn) < 0.001) {
        // A bird flying straight out can turn to either side.
        vec3.cross(
          turn,
          velocity,
          Math.abs(velocity[0]) > Math.abs(velocity[2]) ? [0, 0, 1] : [1, 0, 0]
        );
      }
      vec3.normalize(turn, turn);
      const strength = flockSettings.edgeStrength * Math.min(1, margin / 10);
      vec3.scaleAndAdd(acceleration, acceleration, turn, -strength);
    });
}

export function avoidPointer(world: World) {
  const pointer = world.get(Pointer);
  if (!pointer) return;
  const { x, y, unitsPerPixel } = pointer;
  const radius = 48 * unitsPerPixel;

  world
    .query(Acceleration, R(Position, Velocity))
    .each(({ value: acceleration }, { value: position }, { value: [vx, vy] }) => {
      let dx = position[0] - x;
      let dy = position[1] - y;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared >= radius * radius) return;

      // Incoming birds turn to the nearest side so they can keep flying forward.
      if (dx * vx + dy * vy <= 0 && (vx !== 0 || vy !== 0)) {
        const side = vx * dy >= vy * dx ? 1 : -1;
        dx = -vy * side;
        dy = vx * side;
      }
      const length = Math.hypot(dx, dy);
      const strength = 75 * (1 - Math.sqrt(distanceSquared) / radius);
      acceleration[0] += strength * (length ? dx / length : 1);
      acceleration[1] += strength * (length ? dy / length : 0);
    });
}

export function moveBoids(world: World) {
  const { minSpeed, maxSpeed, maxAcceleration } = flockSettings;

  world
    .query(Position, Velocity, Acceleration, R(Global(Time)))
    .each(({ value: position }, { value: velocity }, { value: acceleration }, { delta }) => {
      const force = vec3.length(acceleration);
      const step = force > maxAcceleration ? delta * (maxAcceleration / force) : delta;
      vec3.scaleAndAdd(velocity, velocity, acceleration, step);
      vec3.zero(acceleration);
      const speed = vec3.length(velocity);
      if (speed > 0) {
        const clampedSpeed = Math.min(maxSpeed, Math.max(minSpeed, speed));
        vec3.scale(velocity, velocity, clampedSpeed / speed);
      } else {
        velocity[0] = minSpeed;
      }
      vec3.scaleAndAdd(position, position, velocity, delta);
    });
}
