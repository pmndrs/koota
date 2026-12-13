import { Not, R, type World } from 'koota';
import { SPEED } from '../bodies/config';
import { Circle, Position, Velocity } from '../bodies/traits';
import { Repulse } from '../repulsors/traits';
import { BodyBuffer } from './traits';

export function packBodies(world: World) {
  const buffer = world.get(BodyBuffer);
  if (!buffer) return;
  const { matrices, colors } = buffer;
  const capacity = matrices.length / 16;
  const bodies = world.query(R(Position, Circle, Velocity), Not(Repulse));
  const repulsors = world.query(R(Position, Circle), Velocity, Repulse).select(R(Position, Circle));

  // A table's offset counts the rows of the tables before it, so it is the first instance to fill.
  bodies.eachTable((position, circle, velocity, { offset, count }) => {
    const rows = Math.min(count, capacity - offset);
    for (let row = 0; row < rows; row++) {
      // A circle's transform is a uniform scale and a translation in a column-major matrix.
      const m = (offset + row) * 16;
      const scale = circle.radius[row] / 60;
      matrices[m] = scale;
      matrices[m + 5] = scale;
      matrices[m + 10] = scale;
      matrices[m + 12] = position.xy[row * 2];
      matrices[m + 13] = position.xy[row * 2 + 1];
      matrices[m + 15] = 1;

      const c = (offset + row) * 3;
      const speed = Math.hypot(velocity.xy[row * 2], velocity.xy[row * 2 + 1]);
      const intensity = Math.min((speed / 8) * Math.sqrt(SPEED), 1);
      colors[c] = Math.floor((Math.max(0, intensity - 0.2) / 0.8) * 255) / 255;
      colors[c + 1] = Math.floor((Math.max(0, intensity - 0.7) / 0.3) * 255) / 255;
      colors[c + 2] = Math.floor(intensity * 155 + 100) / 255;
    }
  });

  // Repulsors fill the instances after the bodies.
  const start = Math.min(bodies.length, capacity);
  repulsors.eachTable((position, circle, { offset, count }) => {
    const first = start + offset;
    const rows = Math.min(count, capacity - first);
    for (let row = 0; row < rows; row++) {
      const m = (first + row) * 16;
      const scale = circle.radius[row] / 60;
      matrices[m] = scale;
      matrices[m + 5] = scale;
      matrices[m + 10] = scale;
      matrices[m + 12] = position.xy[row * 2];
      matrices[m + 13] = position.xy[row * 2 + 1];
      matrices[m + 15] = 1;

      const c = (first + row) * 3;
      colors[c] = 1;
      colors[c + 1] = 0;
      colors[c + 2] = 0;
    }
  });

  buffer.count = Math.min(start + repulsors.length, capacity);
}
