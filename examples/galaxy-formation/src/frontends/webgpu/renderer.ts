import { DARK_MATTER_COUNT, GAS_COUNT } from '../../cosmos/config';
import { type LayerData, STRIDE } from '../snapshot';
import { diskCode } from './accretion-disk';
import type { Camera } from './camera';

// What every shader sees each frame: the camera's matrices, the canvas size in pixels, how many
// pixels a kiloparsec spans one unit in front of the camera, the largest a point may grow and how
// many pixels make one of the page's, so pixel sizes look the same on any screen. Then the black
// hole: its direction from the camera, its mass as the length GM / c² in kiloparsecs, zero when
// nothing bends light, and its distance. Then how much the light is scaled before it is mapped to
// the screen, how far the camera is from what it looks at, and the disk's heat and time in seconds
const frameCode = /* wgsl */ `
  struct Frame {
    projection: mat4x4f,
    view: mat4x4f,
    viewport: vec2f,
    scale: f32,
    largest: f32,
    pixel: f32,
    holeX: f32,
    holeY: f32,
    holeZ: f32,
    lensMass: f32,
    lensDepth: f32,
    exposure: f32,
    distance: f32,
    heat: f32,
    diskTime: f32,
  };
  @group(0) @binding(0) var<uniform> frame: Frame;

  // Light adds up in two targets, light from behind the black hole that it bends and light from
  // in front of it that passes straight. Each adds up its gas's brightness apart, in alpha, so the
  // light of gas can saturate where it piles up
  struct Light {
    @location(0) behind: vec4f,
    @location(1) front: vec4f,
  };

  // A lens bends light from far behind it by the full angle, and light that starts nearer by the
  // share of its path that lies past the lens, so the stars around it stay where they are
  fn split(color: vec3f, gas: f32, depth: f32) -> Light {
    let past = max(depth - frame.lensDepth, 0.0) / depth;
    let behind = select(0.0, past, frame.lensMass > 0.0);
    let light = vec4f(color, gas * luminance(color));
    return Light(light * behind, light * (1.0 - behind));
  }

  // Maps exposed linear light to what a screen shows with the ACES filmic curve, as three.js does,
  // so bright light rolls off to white instead of clipping
  fn fit(v: vec3f) -> vec3f {
    let a = v * (v + 0.0245786) - 0.000090537;
    let b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
  }

  fn aces(color: vec3f) -> vec3f {
    let input = mat3x3f(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
    let output = mat3x3f(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
    return clamp(output * fit(input * color), vec3f(0.0), vec3f(1.0));
  }

  fn luminance(color: vec3f) -> f32 {
    return dot(color, vec3f(0.2126, 0.7152, 0.0722));
  }

  // Encodes linear color as sRGB
  fn encode(c: vec3f) -> vec3f {
    let low = c * 12.92;
    let high = 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055;
    return select(high, low, c <= vec3f(0.0031308));
  }

  // The corners of a quad drawn as a strip of two triangles, from -1 to 1
  fn cornerOf(index: u32) -> vec2f {
    return vec2f(f32(index & 1u), f32(index >> 1u)) * 2.0 - 1.0;
  }
`;

// Each particle is a quad facing the camera with a set size in kiloparsecs, at least a pixel or
// so across, and its own color. The colors add up where particles overlap, the way light does.
// Gas is a soft round glow. Stars and dark matter are hard square pixels, each standing for many
// stars or much matter, so a square that grows past eight of the page's pixels breaks into four
// half as wide, scattered about it, and each of those again, three times over
const pointCode = /* wgsl */ `
  ${frameCode}
  struct Layer { smallest: f32, sharpness: f32, square: f32, gas: f32, leaves: f32 };
  @group(1) @binding(0) var<uniform> layer: Layer;
  @group(1) @binding(1) var<storage, read> points: array<f32>;

  struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) tint: vec3f,
    @location(1) corner: vec2f,
    @location(2) depth: f32,
  };

  // Mixes a number into one that looks random, the PCG hash
  fn mixBits(value: u32) -> u32 {
    let state = value * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
  }

  // An offset from -0.5 to 0.5 on each axis, the same every frame for the same key
  fn scatter(key: u32) -> vec3f {
    let a = mixBits(key);
    let b = mixBits(a);
    let c = mixBits(b);
    return vec3f(f32(a), f32(b), f32(c)) / 4294967295.0 - 0.5;
  }

  @vertex
  fn vertexMain(
    @builtin(vertex_index) index: u32,
    @builtin(instance_index) instance: u32,
  ) -> Varyings {
    var out: Varyings;
    let leaves = u32(layer.leaves);
    let at = (instance / leaves) * ${STRIDE}u;
    let leaf = instance % leaves;
    var center = vec3f(points[at], points[at + 1u], points[at + 2u]);
    var tint = vec3f(points[at + 3u], points[at + 4u], points[at + 5u]);
    var size = points[at + 6u];
    if (leaves > 1u) {
      // How many times the square has halved, none up to eight of the page's pixels across and
      // three by sixty four. Its leaves are numbered by the quarter they take at each halving, two
      // bits a level, so the leaves of a quarter not yet broken share a place and the first of
      // them draws it with their light while the rest draw nothing
      let wide = size * frame.scale / max(-(frame.view * vec4f(center, 1.0)).z, 1e-30);
      let level = clamp(log2(wide / (8.0 * frame.pixel)), 0.0, 3.0);
      let broken = u32(ceil(level));
      if ((leaf & ((1u << (2u * (3u - broken))) - 1u)) != 0u) {
        return out;
      }
      // Each quarter moves out from its parent's middle as the parent breaks, so the square
      // splits apart rather than jumps
      var key = mixBits(u32(points[at + 7u]));
      var offset = vec3f(0.0);
      for (var j = 1u; j <= broken; j++) {
        key = mixBits(key ^ ((((leaf >> (2u * (3u - j))) & 3u) + 1u) * 2654435769u));
        let opening = clamp(level - f32(j - 1u), 0.0, 1.0);
        offset += scatter(key) * size * 1.5 * exp2(-f32(j)) * opening;
      }
      center += offset;
      size *= exp2(-level);
      tint /= f32(1u << (2u * broken));
    }
    let corner = cornerOf(index);
    let view = frame.view * vec4f(center, 1.0);
    let clip = frame.projection * view;
    let wanted = size * frame.scale / -view.z;
    let pixels = clamp(wanted, layer.smallest * frame.pixel, frame.largest * frame.pixel);
    out.position = vec4f(clip.xy + corner * pixels / frame.viewport * clip.w, clip.zw);
    // A particle keeps the same brightness per pixel at any distance, as anything wide does. One
    // too small to draw spreads its light over the smallest square instead, so it keeps the light it
    // sends and fades as the square of its distance, as a point does
    let spread = min(1.0, wanted / pixels);
    out.tint = tint * spread * spread;
    out.corner = corner;
    out.depth = -view.z;
    return out;
  }

  @fragment
  fn fragmentMain(in: Varyings) -> Light {
    if (layer.square > 0.5) {
      return split(in.tint, layer.gas, in.depth);
    }
    let r2 = dot(in.corner, in.corner);
    if (r2 > 1.0) {
      discard;
    }
    return split(in.tint * exp(-r2 * layer.sharpness) * (1.0 - r2), layer.gas, in.depth);
  }
`;

// Points of light are quads facing the camera, sized in the page's pixels, with the four thin
// spikes a telescope's mirror supports spread a bright star into
const spriteCode = /* wgsl */ `
  ${frameCode}
  struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) color: vec3f,
    @location(1) corner: vec2f,
    @location(2) depth: f32,
    @location(3) half: f32,
  };

  @vertex
  fn vertexMain(
    @builtin(vertex_index) index: u32,
    @location(0) center: vec3f,
    @location(1) size: f32,
    @location(2) color: vec4f,
  ) -> Varyings {
    let corner = cornerOf(index);
    var out: Varyings;
    // Sprites are placed from what the camera looks at, so they stay put as the camera closes to
    // within a fraction of a black hole's size, far finer than single precision holds far from
    // the galaxy's middle
    let view = vec4f((frame.view * vec4f(center, 0.0)).xyz - vec3f(0.0, 0.0, frame.distance), 1.0);
    // A point's light falls as the square of its distance, and its spikes shrink with it. Within
    // forty kiloparsecs, about the first view, it shows in full
    let near = min(1.0, 40.0 / max(-view.z, 1e-3));
    out.half = size * 0.5 * near;
    out.color = color.rgb * color.a * near * near;
    let clip = frame.projection * view;
    out.position = vec4f(clip.xy + corner * out.half * 2.0 * frame.pixel / frame.viewport * clip.w, clip.zw);
    out.depth = -view.z;
    out.corner = corner;
    return out;
  }

  // A core about two pixels across and a spike along each axis about one pixel thick, both
  // measured in the page's pixels, the spikes fading toward their tips
  @fragment
  fn fragmentMain(in: Varyings) -> Light {
    let along = abs(in.corner);
    let across = along * in.half;
    let core = exp(-dot(across, across) / 2.0);
    let spikes = (1.0 - along.x) * (1.0 - along.x) * exp(-across.y * across.y * 2.0)
      + (1.0 - along.y) * (1.0 - along.y) * exp(-across.x * across.x * 2.0);
    return split(in.color * min(core + 0.6 * spikes, 1.0), 0.0, in.depth);
  }
`;

// Light adds up in linear color in half float targets, which can hold far more than white. This
// pass bends the light from behind the black hole, adds the light from in front, exposes it, maps
// it to what a screen shows and encodes it as sRGB. Lit gas is then shown in a few coarse steps
// blended by an ordered dither, while the dark stays smooth, so light looks crunchy and shadow soft
const toneCode = /* wgsl */ `
  ${frameCode}
  @group(1) @binding(0) var behind: texture_2d<f32>;
  @group(1) @binding(1) var front: texture_2d<f32>;

  // Gas is drawn as if it let all light through, so its light adds up without end. Where it piles
  // up it turns opaque, and light from deep inside is absorbed before it gets out, so what it
  // shows levels off as 1 - e^-τ. The gas's share of the light is dimmed to match, and the gas's
  // brightness kept in alpha
  fn thick(light: vec4f) -> vec4f {
    let gas = light.a;
    if (gas <= 0.0) {
      return vec4f(light.rgb, 0.0);
    }
    let share = min(1.0, gas / max(luminance(light.rgb), 1e-6));
    let shown = 0.25 * (1.0 - exp(-gas / 0.25));
    let rgb = light.rgb * (1.0 - share + share * shown / gas);
    return vec4f(rgb, min(shown, luminance(rgb)));
  }

  // Folds a coordinate back into 0 to size, as if the screen were mirrored at its edges
  fn mirror(at: vec2f, size: vec2f) -> vec2f {
    let wrapped = at - 2.0 * size * floor(at / (2.0 * size));
    return min(wrapped, 2.0 * size - wrapped);
  }

  // The sky and disk share the same light rays, sampled at different resolutions. From a camera
  // x away, a ray at θ to the black hole passes at b = x sin θ / √(1 - 2 / x) in units of GM / c².
  const shadowRadius = 5.196;
  struct LensRay { hole: vec3f, along: f32, side: vec3f, b: f32 };

  fn lensRay(pixel: vec2f, x: f32) -> LensRay {
    let offset = (pixel - frame.viewport * 0.5) * vec2f(1.0, -1.0);
    let d = normalize(vec3f(offset, -frame.scale));
    let hole = vec3f(frame.holeX, frame.holeY, frame.holeZ);
    let along = dot(d, hole);
    let side = d - hole * along;
    return LensRay(hole, along, side, x * length(side) / sqrt(1.0 - 2.0 / x));
  }

  ${diskCode}

  // The pixel a pixel's light came from past the black hole, and one when any light came, zero
  // when the black hole swallowed it. A ray passing b from a black
  // hole is bent by about 4 / b + 15π / 4b² + 128 / 3b³ far out, and near the light ring at
  // b = 3√3 by -ln(b / 3√3 - 1) - 0.40, Bozza 2002, so it is taken as the larger. A ray aimed
  // nearer than the light ring falls in, which shows as a shadow. Only the share (1 + cos θ) / 2
  // of its bending lies ahead of the camera. The screen mirrored at its edges stands in for the
  // sky out of view
  fn bend(pixel: vec2f) -> vec3f {
    if (frame.lensMass <= 0.0) {
      return vec3f(pixel, 1.0);
    }
    let x = frame.lensDepth / frame.lensMass;
    // Inside the photon sphere every inward ray falls in
    if (x <= 3.0) {
      return vec3f(pixel, 0.0);
    }
    let ray = lensRay(pixel, x);
    let b = ray.b;
    if (b <= shadowRadius) {
      return vec3f(pixel, 0.0);
    }
    let weak = 4.0 / b + 11.781 / (b * b) + 42.667 / (b * b * b);
    let strong = -log(b / shadowRadius - 1.0) - 0.4002;
    let seen = atan2(length(ray.side), ray.along) - max(weak, strong) * (1.0 + ray.along) * 0.5;
    let source = ray.hole * cos(seen) + normalize(ray.side) * sin(seen);
    let at = frame.viewport * 0.5 + vec2f(source.x, -source.y) / max(abs(source.z), 1e-6) * frame.scale;
    return vec3f(mirror(at, frame.viewport - 1.0), 1.0);
  }

  // A triangle that covers the screen
  @vertex
  fn vertexMain(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
    let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
    return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
  }

  @fragment
  fn fragmentMain(@builtin(position) position: vec4f) -> @location(0) vec4f {
    // Lensing keeps surface brightness, so each pixel only shows light from somewhere else
    let bent = bend(position.xy);
    let mapped = thick(textureLoad(behind, vec2i(bent.xy), 0)) * bent.z
      + thick(textureLoad(front, vec2i(position.xy), 0));
    let color = encode(aces(mapped.rgb * frame.exposure));
    // Fewer steps of brightness the brighter the gas, from smooth in the dark to a handful in the
    // light. Stars and glows stay solid, so only pixels whose light is mostly gas step. Only the
    // brightness steps, so the color keeps its hue
    let brightness = luminance(color);
    let gas = smoothstep(0.6, 1.0, mapped.a / max(luminance(mapped.rgb), 1e-6));
    let steps = mix(64.0, 5.0, smoothstep(0.12, 0.5, brightness) * gas);
    // Each block of two by two of the page's pixels rounds up or down by its place in a 4 by 4
    // Bayer matrix
    let bayer = array(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
    let size = 2.0 * frame.pixel;
    let cell = floor(position.xy / size);
    let block = vec2u(cell) % 4u;
    let threshold = (bayer[block.y * 4u + block.x] + 0.5) / 16.0;
    let stepped = floor(brightness * steps + threshold) / steps;
    let sky = min(color * stepped / max(brightness, 1e-4), vec3f(1.0));
    return vec4f(accretionDisk((cell + 0.5) * size, threshold, sky), 1.0);
  }
`;

// Each sprite is eight numbers in a row: its position, its size, its color and opacity
export const SPRITE_STRIDE = 8;
export type SpriteBatch = { data: Float32Array; count: number; buffer: GPUBuffer };
type PointLayer = {
  buffer: GPUBuffer;
  group: GPUBindGroup;
  count: number;
  leaves: number;
  visible: boolean;
};

const additive: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

export async function createRenderer(canvas: HTMLCanvasElement) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('This browser has no WebGPU');
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu')!;
  const screen = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format: screen, alphaMode: 'opaque' });
  const format = 'rgba16float';

  // The uniform struct ends on a 16 byte boundary
  const frameData = new Float32Array(48);
  const frameBuffer = device.createBuffer({
    size: frameData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const frameLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
    ],
  });
  const frameGroup = device.createBindGroup({
    layout: frameLayout,
    entries: [{ binding: 0, resource: { buffer: frameBuffer } }],
  });
  const layerLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  });

  const pointModule = device.createShaderModule({ code: pointCode });
  const pointPipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layerLayout] }),
    vertex: { module: pointModule },
    fragment: {
      module: pointModule,
      targets: [
        { format, blend: additive },
        { format, blend: additive },
      ],
    },
    primitive: { topology: 'triangle-strip' },
  });

  function createLayer(
    smallest: number,
    sharpness: number,
    square: boolean,
    gas = false
  ): PointLayer {
    // A square breaks into up to sixty four
    const leaves = square ? 64 : 1;
    const uniforms = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(
      uniforms,
      0,
      new Float32Array([smallest, sharpness, square ? 1 : 0, gas ? 1 : 0, leaves])
    );
    // Particles are only made at the start, so no kind of matter outgrows them all
    const buffer = device.createBuffer({
      size: (DARK_MATTER_COUNT + GAS_COUNT) * STRIDE * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    return {
      buffer,
      group: device.createBindGroup({
        layout: layerLayout,
        entries: [
          { binding: 0, resource: { buffer: uniforms } },
          { binding: 1, resource: { buffer } },
        ],
      }),
      count: 0,
      leaves,
      visible: true,
    };
  }

  const spriteModule = device.createShaderModule({ code: spriteCode });
  const spriteBatch = (): SpriteBatch => ({
    data: new Float32Array(64 * SPRITE_STRIDE),
    count: 0,
    buffer: device.createBuffer({
      size: 64 * SPRITE_STRIDE * 4,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    }),
  });

  const toneModule = device.createShaderModule({ code: toneCode });
  const tonePipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({
      bindGroupLayouts: [
        frameLayout,
        device.createBindGroupLayout({
          entries: [0, 1].map((binding) => ({
            binding,
            visibility: GPUShaderStage.FRAGMENT,
            texture: {},
          })),
        }),
      ],
    }),
    vertex: { module: toneModule },
    fragment: { module: toneModule, targets: [{ format: screen }] },
  });

  return {
    canvas,
    device,
    tonePipeline,
    // The targets light adds up in, made again when the canvas changes size
    light: null as { behind: GPUTexture; front: GPUTexture; group: GPUBindGroup } | null,
    context,
    frameBuffer,
    frameGroup,
    frameData,
    pointPipeline,
    layers: {
      darkMatter: createLayer(1.5, 2, true),
      gas: createLayer(1, 3, false, true),
      nebulae: createLayer(1, 3, false),
      stars: createLayer(2, 2, true),
    },
    // Glows add their light before the lens bends it
    glowPipeline: device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module: spriteModule,
        buffers: [
          {
            arrayStride: SPRITE_STRIDE * 4,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32' },
              { shaderLocation: 2, offset: 16, format: 'float32x4' },
            ],
          },
        ],
      },
      fragment: {
        module: spriteModule,
        targets: [
          { format, blend: additive },
          { format, blend: additive },
        ],
      },
      primitive: { topology: 'triangle-strip' },
    }),
    // How much light is scaled before it is mapped to the screen, set by the frontend
    exposure: 1 / 0.6,
    // Where the black hole that bends light is, and its mass as GM / c² in kiloparsecs, zero to
    // bend nothing
    lens: { x: 0, y: 0, z: 0, mass: 0, heat: 0, time: 0 },
    // What the camera looks at, which sprites are placed from
    origin: [0, 0, 0] as [number, number, number],
    glows: spriteBatch(),
  };
}

export type Renderer = Awaited<ReturnType<typeof createRenderer>>;

/** Uploads a snapshot's particles for a layer, only the part in use. */
export function uploadLayer(renderer: Renderer, layer: PointLayer, data: LayerData) {
  layer.count = data.count;
  if (data.count > 0) {
    renderer.device.queue.writeBuffer(layer.buffer, 0, data.data, 0, data.count * STRIDE);
  }
}

/** Adds a point of light to a batch, growing it when full. */
export function addSprite(
  renderer: Renderer,
  batch: SpriteBatch,
  x: number,
  y: number,
  z: number,
  size: number,
  r: number,
  g: number,
  b: number,
  opacity: number
) {
  if ((batch.count + 1) * SPRITE_STRIDE > batch.data.length) {
    const data = new Float32Array(batch.data.length * 2);
    data.set(batch.data);
    batch.data = data;
    batch.buffer.destroy();
    batch.buffer = renderer.device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
  }
  const at = batch.count++ * SPRITE_STRIDE;
  const { data } = batch;
  data[at] = x - renderer.origin[0];
  data[at + 1] = y - renderer.origin[1];
  data[at + 2] = z - renderer.origin[2];
  data[at + 3] = size;
  data[at + 4] = r;
  data[at + 5] = g;
  data[at + 6] = b;
  data[at + 7] = opacity;
}

/** Puts the black hole in the camera's frame: its direction and its distance. */
function placeLens(renderer: Renderer, camera: Camera) {
  const { frameData, lens, origin } = renderer;
  const { view, orbit } = camera;
  // Into the camera's frame from what it looks at, as sprites are placed, with matrices stored
  // column by column
  const apart = [lens.x - origin[0], lens.y - origin[1], lens.z - origin[2]];
  const seen = [0, 0, -orbit[0]];
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) seen[row] += view[column * 4 + row] * apart[column];
  }
  const distance = Math.hypot(seen[0], seen[1], seen[2]);
  frameData.set([seen[0] / distance, seen[1] / distance, seen[2] / distance], 37);
  frameData[40] = lens.mass;
  frameData[41] = distance;
}

/**
 * Draws the particle layers and the glows over them, bends and maps the light they add up to onto
 * the screen.
 */
export function draw(renderer: Renderer, camera: Camera) {
  const { device, canvas, frameData, layers } = renderer;
  frameData.set(camera.projection, 0);
  frameData.set(camera.view, 16);
  frameData[32] = canvas.width;
  frameData[33] = canvas.height;
  frameData[34] = canvas.height / (2 * Math.tan(camera.fov / 2));
  // The largest point WebGL drew, so the hot halo's wide particles fade into a haze the same way
  frameData[35] = 511;
  frameData[36] = canvas.width / canvas.clientWidth;
  placeLens(renderer, camera);
  frameData[42] = renderer.exposure;
  frameData[43] = camera.orbit[0];
  frameData[44] = renderer.lens.heat;
  frameData[45] = renderer.lens.time;
  device.queue.writeBuffer(renderer.frameBuffer, 0, frameData);
  if (renderer.glows.count > 0) {
    const { glows } = renderer;
    device.queue.writeBuffer(glows.buffer, 0, glows.data, 0, glows.count * SPRITE_STRIDE);
  }

  let light = renderer.light;
  if (!light || light.front.width !== canvas.width || light.front.height !== canvas.height) {
    light?.behind.destroy();
    light?.front.destroy();
    const target = () =>
      device.createTexture({
        size: [canvas.width, canvas.height],
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    const behind = target();
    const front = target();
    const group = device.createBindGroup({
      layout: renderer.tonePipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: behind.createView() },
        { binding: 1, resource: front.createView() },
      ],
    });
    light = renderer.light = { behind, front, group };
  }

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [light.behind, light.front].map((texture) => ({
      view: texture.createView(),
      clearValue: { r: 0, g: 0, b: 0, a: 0 },
      loadOp: 'clear' as const,
      storeOp: 'store' as const,
    })),
  });
  pass.setBindGroup(0, renderer.frameGroup);
  pass.setPipeline(renderer.pointPipeline);
  for (const layer of [layers.darkMatter, layers.gas, layers.nebulae, layers.stars]) {
    if (!layer.visible || layer.count === 0) continue;
    pass.setBindGroup(1, layer.group);
    pass.draw(4, layer.count * layer.leaves);
  }
  if (renderer.glows.count > 0) {
    pass.setPipeline(renderer.glowPipeline);
    pass.setVertexBuffer(0, renderer.glows.buffer);
    pass.draw(4, renderer.glows.count);
  }
  pass.end();

  const tone = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: renderer.context.getCurrentTexture().createView(),
        loadOp: 'clear',
        storeOp: 'store',
      },
    ],
  });
  tone.setPipeline(renderer.tonePipeline);
  tone.setBindGroup(0, renderer.frameGroup);
  tone.setBindGroup(1, light.group);
  tone.draw(3);
  tone.end();
  device.queue.submit([encoder.finish()]);
  renderer.glows.count = 0;
}
