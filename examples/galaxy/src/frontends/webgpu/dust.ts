function smooth(t: number) {
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function sample(field: Float32Array, size: number, x: number, y: number, z: number) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const mask = size - 1;
  const x0 = i & mask;
  const x1 = (i + 1) & mask;
  const y0 = (j & mask) * size;
  const y1 = ((j + 1) & mask) * size;
  const z0 = (k & mask) * size * size;
  const z1 = ((k + 1) & mask) * size * size;
  const u = smooth(x - i);
  const v = smooth(y - j);
  const w = smooth(z - k);
  const a = mix(field[z0 + y0 + x0], field[z0 + y0 + x1], u);
  const b = mix(field[z0 + y1 + x0], field[z0 + y1 + x1], u);
  const c = mix(field[z1 + y0 + x0], field[z1 + y0 + x1], u);
  const d = mix(field[z1 + y1 + x0], field[z1 + y1 + x1], u);
  return mix(mix(a, b, v), mix(c, d, v), w);
}

/** Tileable density fluctuations below the resolution of the gas simulation. */
function dustVolume(size: number) {
  const field = new Float32Array(size ** 3);
  let seed = 17;
  // Add successively finer clouds in log density. Wrap each lattice on all three axes.
  for (let cells = 4, amplitude = 6.5; cells < size; cells *= 2, amplitude *= 0.78) {
    const noise = new Float32Array(cells ** 3);
    for (let i = 0; i < noise.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      noise[i] = amplitude * (seed / 2 ** 31 - 1);
    }
    const stride = size / cells;
    let at = 0;
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          // Let the larger clouds bend the fine structure around them.
          const warp = field[at] * 0.055;
          field[at++] += sample(
            noise,
            cells,
            x / stride + warp,
            y / stride - warp,
            z / stride + warp
          );
        }
      }
    }
  }

  // Store the density and thin folds in the same volume. The folds trace
  // surfaces of constant log density inside the turbulent cloud.
  const folds = new Float32Array(field.length);
  let sum = 0;
  for (let i = 0; i < field.length; i++) {
    folds[i] = 255 * Math.exp(-0.5 * field[i] ** 2);
    field[i] = Math.min(2048, Math.exp(field[i]));
    sum += field[i];
  }
  // A byte value of four represents the mean density at every level of detail.
  const scale = (4 * field.length) / sum;
  for (let i = 0; i < field.length; i++) field[i] *= scale;
  return { density: field, folds };
}

export function createDustTextures(device: GPUDevice) {
  const size = 128;
  const { density, folds } = dustVolume(size);
  function createTexture(format: GPUTextureFormat) {
    return device.createTexture({
      dimension: '3d',
      size: [size, size, size],
      format,
      mipLevelCount: Math.log2(size) + 1,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }
  // The projected clouds read density seven times per ray. Keep those
  // samples in one byte while the volume shaders read both channels together.
  const profile = createTexture('r8unorm');
  const clouds = createTexture('rg8unorm');
  for (let width = size, mipLevel = 0; width >= 1; width /= 2, mipLevel++) {
    const values = new Uint8ClampedArray(density.subarray(0, width ** 3));
    device.queue.writeTexture(
      { texture: profile, mipLevel },
      values,
      { bytesPerRow: width, rowsPerImage: width },
      [width, width, width]
    );
    const data = new Uint8ClampedArray(2 * width ** 3);
    for (let i = 0; i < width ** 3; i++) {
      data[2 * i] = values[i];
      data[2 * i + 1] = folds[i];
    }
    device.queue.writeTexture(
      { texture: clouds, mipLevel },
      data,
      { bytesPerRow: 2 * width, rowsPerImage: width },
      [width, width, width]
    );
    if (width === 1) break;
    // Average each 2 × 2 × 2 block in place before encoding the next mip.
    for (const field of [density, folds]) {
      let at = 0;
      const plane = width * width;
      for (let z = 0; z < width; z += 2) {
        for (let y = 0; y < width; y += 2) {
          for (let x = 0; x < width; x += 2) {
            const i = z * plane + y * width + x;
            const j = i + plane;
            const near = field[i] + field[i + 1] + field[i + width] + field[i + width + 1];
            const far = field[j] + field[j + 1] + field[j + width] + field[j + width + 1];
            field[at++] = (near + far) / 8;
          }
        }
      }
    }
  }
  return { clouds: clouds.createView(), density: profile.createView() };
}
