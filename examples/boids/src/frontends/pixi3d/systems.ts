import { Global, R, system } from 'koota';
import type { Buffer, ITypedArray } from 'pixi.js';
import { Position, Velocity } from '../../boids/traits';
import { Time } from '../../time/traits';
import { createBirdColors } from '../colors';
import { createBirdArrays } from './paper-bird';
import { PixiScene } from './traits';

// PixiJS types buffer data as an ArrayBuffer, although it takes typed arrays.
function upload(buffer: Buffer, data: Float32Array) {
  buffer.update(data as unknown as ITypedArray);
}

export const syncBirds = system((world) => {
  const { birds } = world.get(PixiScene)!;
  const boids = world.query(R(Position, Velocity));
  if (boids.length > birds.arrays.capacity) {
    const capacity = Math.max(boids.length, birds.arrays.capacity * 2);
    birds.arrays = createBirdArrays(capacity);
    upload(birds.buffers.color, createBirdColors(capacity));
  }
  const { position, velocity } = birds.arrays;

  // The offset counts the rows of the tables before this one, so it is the first bird to fill.
  for (const { table, offset } of boids.tables()) {
    const [positions, velocities] = table.columns;
    position.set(positions.value.subarray(0, table.count * 3), offset * 3);
    velocity.set(velocities.value.subarray(0, table.count * 3), offset * 3);
  }
  upload(birds.buffers.position, position.subarray(0, boids.length * 3));
  upload(birds.buffers.velocity, velocity.subarray(0, boids.length * 3));
});

export const syncClock = system((world) => {
  world.query(R(Global(PixiScene, Time))).each(({ clock }, { current }) => {
    clock.uniforms.u_Time = current / 1000;
  });
});
