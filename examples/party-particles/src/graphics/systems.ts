import { R, type World } from 'koota';
import { Color, ParticleCycle, Position, Size } from '../particles/traits';
import { ParticleBuffer } from './traits';

// Declared once at module scope so V8 avoids closure checks across 40,000 rows per frame.
const pack = {
  positionSize: new Float32Array(0),
  color: new Uint8Array(0),
  offset: 0,
};

function packParticleRow(
  position: { readonly value: readonly number[] },
  size: { readonly value: readonly number[] },
  color: { readonly rgb: readonly number[] },
  row: number
) {
  const xyz = row * 3;
  const offset = pack.offset;
  pack.positionSize[offset] = position.value[xyz];
  pack.positionSize[offset + 1] = position.value[xyz + 1];
  pack.positionSize[offset + 2] = position.value[xyz + 2];
  pack.positionSize[offset + 3] = size.value[row];
  pack.color[offset] = color.rgb[xyz];
  pack.color[offset + 1] = color.rgb[xyz + 1];
  pack.color[offset + 2] = color.rgb[xyz + 2];
  pack.color[offset + 3] = 255;
  pack.offset = offset + 4;
}

export function packParticles(world: World) {
  const buffer = world.get(ParticleBuffer)!;
  const { limit } = world.get(ParticleCycle)!;
  if (buffer.positionSize.length !== limit * 4) {
    buffer.positionSize = new Float32Array(limit * 4);
    buffer.color = new Uint8Array(limit * 4);
  }
  pack.positionSize = buffer.positionSize;
  pack.color = buffer.color;
  pack.offset = 0;
  world.query(R(Position, Size, Color)).eachRow(packParticleRow);
  buffer.count = pack.offset / 4;
}
