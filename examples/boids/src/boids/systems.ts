import { Global, R, Self, system } from 'koota';
import { vec3 } from 'math';
import { Pointer } from '../input/traits';
import { NeighborOf } from '../neighbors/traits';
import { Time } from '../time/traits';
import { flockSettings } from './config';
import { Acceleration, FlockBounds, Position, Velocity } from './traits';

export const applyCohesion = system((world) => {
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
});

export const applySeparation = system((world) => {
  const offset = vec3.create();
  const own = vec3.create();
  const scratch = vec3.create();
  const positions = world.query(R(Position));
  const { personalSpace, separation } = flockSettings;

  world
    .query(Acceleration, R(Position), NeighborOf('*'), Self)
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
});

export const applyAlignment = system((world) => {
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
});

export const followAirCurrents = system((world) => {
  world
    .query(Acceleration, R(Position, Global(Time)))
    .each(({ value: acceleration }, { value: position }, { current }) => {
      const time = current / 1000;
      acceleration.$0 += 2.5 * Math.cos(position.$1 / 30 + time * 0.2);
      acceleration.$1 += 2.5 * Math.sin(position.$0 / 30 - time * 0.2);
    });
});

export const avoidEdges = system((world) => {
  const { edgeStrength } = flockSettings;
  world
    .query(Acceleration, R(Position, Velocity, Global(FlockBounds)))
    .each(({ value: acceleration }, { value: position }, { value: velocity }, { radius }) => {
      const px = position.$0;
      const py = position.$1;
      const pz = position.$2;
      const vx = velocity.$0;
      const vy = velocity.$1;
      const vz = velocity.$2;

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
      acceleration.$0 += tx * strength;
      acceleration.$1 += ty * strength;
      acceleration.$2 += tz * strength;
    });
});

export const avoidPointer = system((world) => {
  // Walks only while the world has a pointer.
  world
    .query(Acceleration, R(Position, Velocity, Global(Pointer)))
    .each(({ value: acceleration }, { value: position }, { value: velocity }, { x, y, radius }) => {
      let dx = position.$0 - x;
      let dy = position.$1 - y;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared >= radius * radius) return;

      const vx = velocity.$0;
      const vy = velocity.$1;
      // Incoming birds turn to the nearest side so they can keep flying forward.
      if (dx * vx + dy * vy <= 0 && (vx !== 0 || vy !== 0)) {
        const side = vx * dy >= vy * dx ? 1 : -1;
        dx = -vy * side;
        dy = vx * side;
      }
      const length = Math.hypot(dx, dy);
      const strength = 75 * (1 - Math.sqrt(distanceSquared) / radius);
      acceleration.$0 += strength * (length ? dx / length : 1);
      acceleration.$1 += strength * (length ? dy / length : 0);
    });
});

export const moveBoids = system((world) => {
  const { minSpeed, maxSpeed, maxAcceleration } = flockSettings;

  world
    .query(Position, Velocity, Acceleration, R(Global(Time)))
    .each((body, motion, push, { delta }) => {
      const position = body.value;
      const velocity = motion.value;
      const acceleration = push.value;
      const ax = acceleration.$0;
      const ay = acceleration.$1;
      const az = acceleration.$2;
      const force = Math.hypot(ax, ay, az);
      const step = force > maxAcceleration ? delta * (maxAcceleration / force) : delta;

      let vx = velocity.$0 + ax * step;
      let vy = velocity.$1 + ay * step;
      let vz = velocity.$2 + az * step;
      acceleration.$0 = 0;
      acceleration.$1 = 0;
      acceleration.$2 = 0;

      const speed = Math.hypot(vx, vy, vz);
      if (speed > 0) {
        const scale = Math.min(maxSpeed, Math.max(minSpeed, speed)) / speed;
        vx *= scale;
        vy *= scale;
        vz *= scale;
      } else {
        vx = minSpeed;
      }
      velocity.$0 = vx;
      velocity.$1 = vy;
      velocity.$2 = vz;
      position.$0 += vx * delta;
      position.$1 += vy * delta;
      position.$2 += vz * delta;
    });
});
