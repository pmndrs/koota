import { dustFlowCode } from './inflow';

// A four-kpc cube around the camera target. The cells are 50 pc wide.
const side = 80;
const slices = 12;

export const interiorCode = /* wgsl */ `
  const width = 4.0;
  const slices = ${slices}u;

  // Fade to the projected gas layer before any part of the kernel leaves the cube.
  fn localShare(p: vec3f, h: f32) -> f32 {
    return (1.0 - smoothstep(1.52, 1.96, length(p) + 0.8 * h))
      * (1.0 - smoothstep(0.46, 0.72, h));
  }

  // Each slice stores the integrated column from the eye to that depth in kpc.
  // Quadratic spacing gives nearby stars and dust finer depth resolution.
  fn sightline(uv: vec2f, depth: f32) -> vec3f {
    let slice = sqrt(clamp(depth / width, 0.0, 1.0)) * f32(slices);
    let xy = select(uv, uv.yx, frame.viewport.y > frame.viewport.x);
    return vec3f(xy, (slice + 0.5) / f32(slices + 1u));
  }
`;

const computeCode = /* wgsl */ `
  ${dustFlowCode}

  const side = ${side}u;
  struct Cell {
    red: atomic<u32>,
    green: atomic<u32>,
    blue: atomic<u32>,
    dust: atomic<u32>,
    light: atomic<u32>,
  }
  @group(0) @binding(1) var<storage, read_write> cells: array<Cell>;
  @group(0) @binding(2) var<storage, read> positions: array<f32>;
  @group(0) @binding(3) var<storage, read> sizes: array<f32>;
  @group(0) @binding(4) var<storage, read> colors: array<f32>;
  @group(0) @binding(5) var<storage, read> dust: array<f32>;
  @group(0) @binding(6) var<storage, read> stars: array<f32>;
  @group(0) @binding(7) var<storage, read> luminosity: array<f32>;

  fn index(p: vec3u) -> u32 {
    return p.x + side * (p.y + side * p.z);
  }

  // One workgroup per particle. Add in fixed point so overlapping particles can
  // contribute in any order. Light uses the blue luminosity of the stellar population.
  @compute @workgroup_size(64)
  fn deposit(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
    let star = group.x < u32(frame.stars);
    let i = select(group.x - u32(frame.stars), group.x, star);
    let at = i * 3u;
    var p: vec3f;
    var radius: f32;
    var peak: vec4f;
    var light: f32;
    if (star) {
      p = vec3f(stars[at], stars[at + 1u], stars[at + 2u]) - frame.origin;
      if (length(p) > 2.4) { return; }
      radius = 0.4;
      light = luminosity[at + 2u] * 256.0;
    } else {
      p = vec3f(positions[at], positions[at + 1u], positions[at + 2u]) - frame.origin;
      let h = 0.5 * sizes[i];
      let share = localShare(p, h);
      if (share <= 0.0 || h <= 0.0) { return; }
      // (1 - r²)^5.5 projects to the same sixth power as the exterior gas.
      // Its central chord integrates to 0.7087 times the smoothing radius.
      radius = max(h, 1.5 * width / f32(side));
      let area = (h / radius) * (h / radius);
      let scale = share * area * 4096.0 / (0.7087 * radius);
      peak = vec4f(colors[at], colors[at + 1u], colors[at + 2u], dust[i] * 28.0 / 3.141593) * scale;
    }
    let center = (p / width + 0.5) * f32(side) - 0.5;
    let span = f32(side) * radius / width;
    let extent = span * select(0.8, 1.0, star);
    let lo = vec3u(ceil(max(center - extent, vec3f(0))));
    let hi = vec3u(floor(clamp(center + extent, vec3f(0), vec3f(f32(side - 1u)))));
    if (any(lo > hi)) { return; }
    let size = hi - lo + 1u;
    for (var j = lane; j < size.x * size.y * size.z; j += 64u) {
      let cell = lo + vec3u(j % size.x, (j / size.x) % size.y, j / (size.x * size.y));
      let d = (vec3f(cell) - center) / span;
      let r2 = dot(d, d);
      let u = 1.0 - r2;
      if (u < select(0.36, 0.0, star)) { continue; }
      let k = index(cell);
      if (star) {
        // Soften the inverse-square light profile across the unresolved association.
        atomicAdd(&cells[k].light, u32(light * u * u / (0.025 + r2) + 0.5));
      } else {
        let value = vec4u(peak * (u * u * u * u * u * sqrt(u)) + 0.5);
        atomicAdd(&cells[k].red, value.r);
        atomicAdd(&cells[k].green, value.g);
        atomicAdd(&cells[k].blue, value.b);
        atomicAdd(&cells[k].dust, value.a);
      }
    }
  }

  @group(0) @binding(8) var density: texture_storage_3d<rgba16float, write>;
  @group(0) @binding(9) var clouds: texture_3d<f32>;
  @group(0) @binding(10) var repeating: sampler;
  @group(0) @binding(11) var flow: texture_3d<f32>;

  // The unresolved folds travel with the gas. Crossfade two traces to limit
  // stretching without ever showing a trace reset.
  fn folds(p: vec3f, frequency: f32, mip: f32, period: f32) -> vec2f {
    let uv = clamp(p / f32(textureDimensions(flow).x) + 0.5, vec3f(0.025), vec3f(0.975));
    let v = textureSampleLevel(flow, repeating, uv, 0.0).xyz;
    let age = fract(frame.elapsed / period + vec2f(0, 0.5)) * period;
    let a = textureSampleLevel(clouds, repeating, frequency * (p - v * age.x), mip).rg;
    let b = textureSampleLevel(clouds, repeating, frequency * (p - v * age.y), mip).rg;
    let shape = mix(a, b, smoothstep(0.0, 0.5 * period, abs(age.x - 0.5 * period)));
    return smoothstep(vec2f(0.0, 0.12), vec2f(0.036, 0.7), shape);
  }

  fn gradient(i: u32, stride: u32) -> vec2f {
    let a = i + stride;
    let b = i - stride;
    let light = f32(atomicLoad(&cells[a].light)) - f32(atomicLoad(&cells[b].light));
    let dust = f32(atomicLoad(&cells[b].dust)) - f32(atomicLoad(&cells[a].dust));
    return vec2f(light / 256.0, dust / 4096.0);
  }

  @compute @workgroup_size(4, 4, 4)
  fn illuminate(@builtin(global_invocation_id) cell: vec3u) {
    let i = index(cell);
    let sums = vec4f(f32(atomicLoad(&cells[i].red)), f32(atomicLoad(&cells[i].green)),
      f32(atomicLoad(&cells[i].blue)), f32(atomicLoad(&cells[i].dust))) / 4096.0;
    if (all(sums == vec4f(0.0)) || any(cell == vec3u(0)) || any(cell == vec3u(side - 1u))) {
      textureStore(density, cell, vec4f(0.0));
      return;
    }

    // Light the faces pointing toward nearby clusters, leaving dense interiors in shade.
    let dx = gradient(i, 1u);
    let dy = gradient(i, side);
    let dz = gradient(i, side * side);
    let dir = vec3f(dx.x, dy.x, dz.x);
    let normal = vec3f(dx.y, dy.y, dz.y);
    let facing = dot(normal, dir) * inverseSqrt(dot(dir, dir) + 1.0) / (sums.a + 2.0);
    let light = f32(atomicLoad(&cells[i].light)) / 256.0;
    let offset = ((vec3f(cell) + 0.5) / f32(side) - 0.5) * width;
    var shape = folds(frame.origin + offset, 0.48, 1.3, 8.0);
    // Carry the same folds into the gas surveyed around the black hole.
    let r = max(length(offset), width / f32(side));
    if (frame.flux > 0.0 && r < 1.25 * frame.radius) {
      let source = dustSource(offset / r, r);
      let bank = textureSampleLevel(clouds, repeating, source, 2.5).rg;
      let inside = 1.0 - smoothstep(0.35, 1.25, r / frame.radius);
      let carried = smoothstep(vec2f(0.0, 0.12), vec2f(0.036, 0.7), bank);
      shape = mix(shape, carried, 0.32 * frame.flux * inside);
    }

    let clumps = 0.22 + 0.34 * shape.y + 3.5 * shape.x;
    let shade = (0.22 + smoothstep(-0.1, 0.5, facing)) * (0.18 + 1.75 * shape.y + 0.4 * shape.x);
    let illumination = (0.27 + 2.65 * light / (light + 30.0)) * shade;
    textureStore(density, cell, vec4f(sums.rgb * illumination, sums.a * clumps));
  }

  @group(0) @binding(12) var grid: texture_3d<f32>;
  @group(0) @binding(13) var linear: sampler;
  @group(0) @binding(14) var rays: texture_storage_3d<rgba16float, write>;

  // Integrate front to back. Stars read the column at their own depth and the
  // background sees the full path. The camera can start anywhere inside the gas.
  @compute @workgroup_size(8, 8)
  fn march(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(rays).xy;
    if (any(id.xy >= size)) { return; }
    let pixel = (vec2f(id.xy) + 0.5) / vec2f(size) - 0.5;
    let uv = select(pixel, pixel.yx, frame.viewport.y > frame.viewport.x)
      * frame.viewport * vec2f(1.0, -1.0) / frame.scale;
    let dir = (vec4f(uv, -1.0, 0.0) * frame.view).xyz;
    let eye = (vec4f(0.0, 0.0, frame.distance, 0.0) * frame.view).xyz;
    let slope = length(dir);
    let detail = interiorDetail();
    var glow = vec3f(0.0);
    var column = 0.0;
    var start = 0.0;
    textureStore(rays, id, vec4f(0.0));
    for (var z = 1u; z <= slices; z++) {
      let fraction = f32(z) / f32(slices);
      let end = width * fraction * fraction;
      // Anchor the samples to the galaxy during zoom. The two partial
      // steps at the slice boundaries add up to one full step.
      const steps = 5;
      let step = (end - start) / f32(steps);
      let shift = fract((start - frame.distance) / step);
      for (var j = 0; j <= steps; j++) {
        let lo = f32(j) - shift;
        let span = step * (min(lo + 1.0, f32(steps)) - max(lo, 0.0));
        let depth = max(0.0, start + step * (lo + 0.5));
        let p = eye + dir * depth;
        if (any(abs(p) >= vec3f(0.5 * width))) { continue; }
        var gas = textureSampleLevel(grid, linear, p / width + 0.5, 0.0) * (span * slope);
        // Resolve folds through the center and soften them toward the far side.
        if (depth < 2.7 && any(gas > vec4f(0.0))) {
          let shape = folds(frame.origin + p, 1.27, 0.18 + 1.08 * sqrt(depth), 4.0);
          let opacity = 0.22 + 4.4 * shape.x + 0.48 * shape.y;
          let emission = 0.21 + 2.8 * shape.y + 0.24 * shape.x;
          gas *= mix(vec4f(vec3f(emission), opacity), vec4f(1.0), smoothstep(1.45, 2.7, depth));
          // Carry finer folds with the same flow. Bright edges scatter light
          // while dense knots obscure both the gas and stars behind them.
          if (detail > 0.0 && depth < 0.5) {
            let fine = folds(frame.origin + p, 3.8, 0.2 + 3.0 * depth, 4.0);
            let edge = (0.4 + 3.8 * fine.y * fine.y) * (1.0 - 0.7 * fine.x);
            let dust = 0.5 + 0.5 * fine.y + 2.7 * fine.x;
            let weight = 0.55 * detail * (1.0 - smoothstep(0.08, 0.5, depth));
            gas *= mix(vec4f(1.0), vec4f(vec3f(edge), dust), weight);
          }
        }
        glow += gas.rgb * exp(-dustDepth(column + 0.5 * gas.a, 1.5) * 0.92);
        column += gas.a;
      }
      start = end;
      textureStore(rays, vec3u(id.xy, z), vec4f(glow, column));
    }
  }
`;

type Inputs = {
  frame: GPUBuffer;
  gas: Record<'position' | 'size' | 'light' | 'dust', GPUBuffer>;
  stars: Record<'position' | 'light', GPUBuffer>;
  clouds: GPUTextureView;
  flow: GPUTexture;
  repeating: GPUSampler;
  linear: GPUSampler;
};

export function createInterior(device: GPUDevice, frameCode: string, inputs: Inputs) {
  const module = device.createShaderModule({ code: frameCode + interiorCode + computeCode });
  function volume(width: number, height: number, depth: number) {
    return device
      .createTexture({
        dimension: '3d',
        size: [width, height, depth],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      })
      .createView();
  }
  // One ray per six by six pixels at 1080p, with the longer axis along the long edge.
  const columns = 320;
  const rows = 180;
  const rays = volume(columns, rows, slices + 1);
  function kernel(entryPoint: string, bindings: Record<number, GPUBindingResource>) {
    const pipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module, entryPoint },
    });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: Object.entries(bindings).map(([binding, resource]) => ({
        binding: Number(binding),
        resource,
      })),
    });
    return (pass: GPUComputePassEncoder, x: number, y = 1, z = 1) => {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(x, y, z);
    };
  }

  function createGrid() {
    const { frame, gas, stars, clouds, repeating, flow, linear } = inputs;
    const cells = device.createBuffer({
      size: side ** 3 * 5 * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const grid = volume(side, side, side);
    const field = { 0: { buffer: frame }, 1: { buffer: cells } };
    const detail = { 0: { buffer: frame }, 9: clouds, 10: repeating, 11: flow.createView() };
    return {
      cells,
      deposit: kernel('deposit', {
        ...field,
        2: { buffer: gas.position },
        3: { buffer: gas.size },
        4: { buffer: gas.light },
        5: { buffer: gas.dust },
        6: { buffer: stars.position },
        7: { buffer: stars.light },
      }),
      illuminate: kernel('illuminate', { ...detail, 1: { buffer: cells }, 8: grid }),
      march: kernel('march', { ...detail, 12: grid, 13: linear, 14: rays }),
    };
  }
  let grid: ReturnType<typeof createGrid> | undefined;
  // The grid moves with the galaxy. A camera turn only needs to retrace the rays.
  let dirty = true;
  const origin = new Float32Array(3);
  return {
    rays,
    invalidate() {
      dirty = true;
    },
    draw(encoder: GPUCommandEncoder, count: number, center: Float32Array) {
      grid ??= createGrid();
      const rebuild = dirty || center.some((v, i) => v !== origin[i]);
      if (rebuild) encoder.clearBuffer(grid.cells);
      const pass = encoder.beginComputePass();
      if (rebuild) {
        grid.deposit(pass, count);
        grid.illuminate(pass, side / 4, side / 4, side / 4);
        origin.set(center);
        dirty = false;
      }
      grid.march(pass, Math.ceil(columns / 8), Math.ceil(rows / 8));
      pass.end();
    },
  };
}
