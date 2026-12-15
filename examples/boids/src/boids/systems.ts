import { R, type World } from 'koota';
import { vec3 } from 'math';
import { Pointer } from '../input/traits';
import { NeighborOf } from '../neighbors/traits';
import { Time } from '../time/traits';
import { flockSettings } from './config';
import { Acceleration, FlockBounds, Position, Velocity } from './traits';

export function applyCohesion(world: World) {
  const center = vec3.create();
  const scratch = vec3.create();
  const positions = world.query(R(Position));

  world
    .query(Acceleration, R(Position), NeighborOf('*'))
    .each(({ value: acceleration }, { value: position }, neighbors) => {
      vec3.zero(center);
      for (const neighbor of neighbors) {
        vec3.add(center, center, positions.get(neighbor).value.read(scratch));
      }
      vec3.scale(center, center, 1 / neighbors.length);
      vec3.subtract(center, center, position.read(scratch));
      acceleration.read(scratch);
      acceleration.write(vec3.scaleAndAdd(scratch, scratch, center, flockSettings.cohesion));
    });
}

export function applySeparation(world: World) {
  const offset = vec3.create();
  const own = vec3.create();
  const scratch = vec3.create();
  const positions = world.query(R(Position));
  const { personalSpace, separation } = flockSettings;

  world
    .query(Acceleration, R(Position), NeighborOf('*'))
    .each(({ value: acceleration }, { value: position }, neighbors, entity) => {
      position.read(own);
      for (const neighbor of neighbors) {
        vec3.subtract(offset, own, positions.get(neighbor).value.read(scratch));
        const distance = vec3.length(offset);
        if (distance >= personalSpace) continue;
        if (distance === 0) {
          // Coincident neighbors have no direction between them. Give the pair opposite nudges.
          acceleration.$0 += entity < neighbor ? -separation : separation;
        } else {
          const strength = separation * (1 - distance / personalSpace);
          acceleration.read(scratch);
          acceleration.write(vec3.scaleAndAdd(scratch, scratch, offset, strength / distance));
        }
      }
    });
}

export function applyAlignment(world: World) {
  const mean = vec3.create();
  const scratch = vec3.create();
  const velocities = world.query(R(Velocity));

  world
    .query(Acceleration, R(Velocity), NeighborOf('*'))
    .each(({ value: acceleration }, { value: velocity }, neighbors) => {
      vec3.zero(mean);
      for (const neighbor of neighbors) {
        vec3.add(mean, mean, velocities.get(neighbor).value.read(scratch));
      }
      vec3.scale(mean, mean, 1 / neighbors.length);
      vec3.subtract(mean, mean, velocity.read(scratch));
      acceleration.read(scratch);
      acceleration.write(vec3.scaleAndAdd(scratch, scratch, mean, flockSettings.alignment));
    });
}

export function followAirCurrents(world: World) {
  const time = world.get(Time)!.current / 1000;
  world.query(Acceleration, R(Position)).eachRow((acceleration, position, row) => {
    const i = row * 3;
    acceleration.value[i] += 2.5 * Math.cos(position.value[i + 1] / 30 + time * 0.2);
    acceleration.value[i + 1] += 2.5 * Math.sin(position.value[i] / 30 - time * 0.2);
  });
}

export function avoidEdges(world: World) {
  const { radius } = world.get(FlockBounds)!;
  const { edgeStrength } = flockSettings;
  world
    .query(Acceleration, R(Position, Velocity))
    .eachRow((acceleration, position, velocity, row) => {
      const i = row * 3;
      const px = position.value[i];
      const py = position.value[i + 1];
      const pz = position.value[i + 2];
      const vx = velocity.value[i];
      const vy = velocity.value[i + 1];
      const vz = velocity.value[i + 2];

      const speedSq = vx * vx + vy * vy + vz * vz;
      const speed = Math.sqrt(speedSq);
      const distance = Math.hypot(px, py, pz);
      // Start turning with 1.3 seconds of flight left before the edge.
      const margin = distance + speed * 1.3 - radius;
      if (margin <= 0 || speed === 0 || distance === 0) return;

      const outward = px * vx + py * vy + pz * vz;
      // Release the turn once the bird is headed back across the flock.
      if (outward < -0.55 * distance * speed) return;

      // Steer sideways to keep forward speed through the turn.
      const proj = -outward / speedSq;
      let tx = px + vx * proj;
      let ty = py + vy * proj;
      let tz = pz + vz * proj;
      let turnSq = tx * tx + ty * ty + tz * tz;
      if (turnSq < 0.001) {
        // A bird flying straight out can turn to either side.
        if (Math.abs(vx) > Math.abs(vz)) {
          tx = vy;
          ty = -vx;
          tz = 0;
        } else {
          tx = 0;
          ty = vz;
          tz = -vy;
        }
        turnSq = tx * tx + ty * ty + tz * tz;
      }
      const invLen = turnSq > 0 ? 1 / Math.sqrt(turnSq) : 0;
      const strength = -edgeStrength * Math.min(1, margin / 10) * invLen;
      acceleration.value[i] += tx * strength;
      acceleration.value[i + 1] += ty * strength;
      acceleration.value[i + 2] += tz * strength;
    });
}

export function avoidPointer(world: World) {
  const pointer = world.get(Pointer);
  if (!pointer) return;
  const { x, y, radius } = pointer;
  const radiusSq = radius * radius;

  world
    .query(Acceleration, R(Position, Velocity))
    .eachRow((acceleration, position, velocity, row) => {
      const i = row * 3;
      let dx = position.value[i] - x;
      let dy = position.value[i + 1] - y;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared >= radiusSq) return;

      const vx = velocity.value[i];
      const vy = velocity.value[i + 1];
      // Incoming birds turn to the nearest side so they can keep flying forward.
      if (dx * vx + dy * vy <= 0 && (vx !== 0 || vy !== 0)) {
        const side = vx * dy >= vy * dx ? 1 : -1;
        dx = -vy * side;
        dy = vx * side;
      }
      const length = Math.hypot(dx, dy);
      const strength = 75 * (1 - Math.sqrt(distanceSquared) / radius);
      acceleration.value[i] += strength * (length ? dx / length : 1);
      acceleration.value[i + 1] += strength * (length ? dy / length : 0);
    });
}

export function moveBoids(world: World) {
  const { delta } = world.get(Time)!;
  const { minSpeed, maxSpeed, maxAcceleration } = flockSettings;

  world.query(Position, Velocity, Acceleration).eachRow((position, velocity, acceleration, row) => {
    const i = row * 3;
    const ax = acceleration.value[i];
    const ay = acceleration.value[i + 1];
    const az = acceleration.value[i + 2];
    const force = Math.hypot(ax, ay, az);
    const step = force > maxAcceleration ? delta * (maxAcceleration / force) : delta;

    let vx = velocity.value[i] + ax * step;
    let vy = velocity.value[i + 1] + ay * step;
    let vz = velocity.value[i + 2] + az * step;
    acceleration.value[i] = 0;
    acceleration.value[i + 1] = 0;
    acceleration.value[i + 2] = 0;

    const speed = Math.hypot(vx, vy, vz);
    if (speed > 0) {
      const scale = Math.min(maxSpeed, Math.max(minSpeed, speed)) / speed;
      vx *= scale;
      vy *= scale;
      vz *= scale;
    } else {
      vx = minSpeed;
    }
    velocity.value[i] = vx;
    velocity.value[i + 1] = vy;
    velocity.value[i + 2] = vz;
    position.value[i] += vx * delta;
    position.value[i + 1] += vy * delta;
    position.value[i + 2] += vz * delta;
  });
}
