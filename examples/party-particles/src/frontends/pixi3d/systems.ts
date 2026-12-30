import { R, system } from 'koota';
import type { Buffer, ITypedArray } from 'pixi.js';
import { Color, ParticleCycle, Position, Size } from '../../particles/traits';
import { createPointArrays } from './points';
import { PixiScene } from './traits';

// PixiJS types buffer data as an ArrayBuffer, although it takes typed arrays.
function upload(buffer: Buffer, data: Float32Array | Uint8Array) {
  buffer.update(data as unknown as ITypedArray);
}

export const syncPoints = system((world) => {
  const { points } = world.get(PixiScene)!;
  const { limit } = world.get(ParticleCycle)!;
  if (points.arrays.capacity !== limit) points.arrays = createPointArrays(limit);
  const { position, size, color } = points.arrays;
  const particles = world.query(R(Position, Size, Color));

  // Each column is already in its buffer's layout, so a table copies over in three blocks.
  for (const { table, offset } of particles.tables()) {
    const [positions, sizes, colors] = table.columns;
    position.set(positions.value.subarray(0, table.count * 3), offset * 3);
    size.set(sizes.value.subarray(0, table.count), offset);
    color.set(colors.rgba.subarray(0, table.count * 4), offset * 4);
  }

  // PixiJS draws as many points as the position buffer holds.
  const count = particles.length;
  upload(points.buffers.position, position.subarray(0, count * 3));
  upload(points.buffers.size, size.subarray(0, count));
  upload(points.buffers.color, color.subarray(0, count * 4));
});
