import { R, type World } from 'koota';
import { Color, ParticleCycle, Position, Size } from '../particles/traits';
import { ParticleBuffer } from './traits';

export function packParticles(world: World) {
  const buffer = world.get(ParticleBuffer)!;
  const { limit } = world.get(ParticleCycle)!;
  if (buffer.positionSize.length !== limit * 4) {
    buffer.positionSize = new Float32Array(limit * 4);
    buffer.color = new Uint8Array(limit * 4);
  }
  const { positionSize, color } = buffer;
  let offset = 0;
  world.query(R(Position, Size, Color)).eachRow((position, size, { rgb }, row) => {
    const xyz = row * 3;
    positionSize[offset] = position.value[xyz];
    positionSize[offset + 1] = position.value[xyz + 1];
    positionSize[offset + 2] = position.value[xyz + 2];
    positionSize[offset + 3] = size.value[row];
    color[offset] = rgb[xyz];
    color[offset + 1] = rgb[xyz + 1];
    color[offset + 2] = rgb[xyz + 2];
    color[offset + 3] = 255;
    offset += 4;
  });
  buffer.count = offset / 4;
}
