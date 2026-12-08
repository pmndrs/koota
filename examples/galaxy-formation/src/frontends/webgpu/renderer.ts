import { DARK_MATTER_COUNT, GAS_COUNT } from '../../cosmos/config';
import { type LayerData, STRIDE } from '../snapshot';
import type { Camera } from './camera';

// What every shader sees each frame: the camera's matrices, the canvas size in pixels, how many
// pixels a kiloparsec spans one unit in front of the camera, the largest a point may grow, how
// many pixels make one of the page's, so pixel sizes look the same on any screen, and where the
// black hole's lens sits on the screen and its Einstein radius, both in pixels, how far in front
// of the camera it is, and how much the light is scaled before it is mapped to the screen
const frameCode = /* wgsl */ `
  struct Frame {
    projection: mat4x4f,
    view: mat4x4f,
    viewport: vec2f,
    scale: f32,
    largest: f32,
    pixel: f32,
    lensX: f32,
    lensY: f32,
    lensRadius: f32,
    lensDepth: f32,
    exposure: f32,
  };
  @group(0) @binding(0) var<uniform> frame: Frame;

  // Light adds up in two targets, light from behind the black hole that its lens bends and light
  // from in front of or beside it that passes straight. Each adds up its gas's brightness apart,
  // in alpha, so the light of gas can saturate where it piles up
  struct Light {
    @location(0) behind: vec4f,
    @location(1) front: vec4f,
  };

  // A lens bends light more the farther behind it the light starts, and not at all from in front.
  // Light from at least a kiloparsec behind is bent in full, and less on the way to none at the
  // black hole's own distance, so the stars around it stay where they are
  fn split(color: vec3f, gas: f32, depth: f32) -> Light {
    let behind = select(0.0, clamp(depth - frame.lensDepth, 0.0, 1.0), frame.lensRadius > 0.0);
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
// Stars and dark matter are hard square pixels, and gas is a soft round glow
const pointCode = /* wgsl */ `
  ${frameCode}
  struct Layer { smallest: f32, sharpness: f32, square: f32, gas: f32 };
  @group(1) @binding(0) var<uniform> layer: Layer;

  struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) tint: vec3f,
    @location(1) corner: vec2f,
    @location(2) depth: f32,
  };

  @vertex
  fn vertexMain(
    @builtin(vertex_index) index: u32,
    @location(0) center: vec3f,
    @location(1) tint: vec3f,
    @location(2) size: f32,
  ) -> Varyings {
    let corner = cornerOf(index);
    let view = frame.view * vec4f(center, 1.0);
    let clip = frame.projection * view;
    let wanted = size * frame.scale / -view.z;
    let pixels = clamp(wanted, layer.smallest * frame.pixel, frame.largest * frame.pixel);
    var out: Varyings;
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

// Glows and black holes are quads facing the camera, sized in kiloparsecs, each shaded by its
// distance from the middle. Kind 0 is a soft glow bright in the middle and 2 a black disk ringed
// by the hot gas falling into it, a marker far larger than any black hole that fades out once it
// is only a few pixels across, where nothing dark could be seen. Kind 3 is a point of light with the four thin spikes a
// telescope's mirror supports spread a bright star into, sized in the page's pixels
const spriteCode = /* wgsl */ `
  ${frameCode}
  struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) color: vec4f,
    @location(1) corner: vec2f,
    @location(2) @interpolate(flat) kind: u32,
    @location(3) depth: f32,
    @location(4) half: f32,
  };

  @vertex
  fn vertexMain(
    @builtin(vertex_index) index: u32,
    @location(0) center: vec3f,
    @location(1) size: f32,
    @location(2) color: vec4f,
    @location(3) kind: f32,
  ) -> Varyings {
    let corner = cornerOf(index);
    var out: Varyings;
    let view = frame.view * vec4f(center, 1.0);
    out.half = size * 0.5;
    out.color = color;
    if (u32(kind) == 3u) {
      // A point's light falls as the square of its distance, and its spikes shrink with it. Within
      // forty kiloparsecs, about the first view, it shows in full
      let near = min(1.0, 40.0 / max(-view.z, 1e-3));
      out.half *= near;
      out.color = vec4f(color.rgb * near * near, color.a);
      let clip = frame.projection * view;
      out.position = vec4f(clip.xy + corner * out.half * 2.0 * frame.pixel / frame.viewport * clip.w, clip.zw);
    } else {
      out.position = frame.projection * (view + vec4f(corner * size * 0.5, 0.0, 0.0));
    }
    if (u32(kind) == 2u) {
      // The dark disk is three tenths of the sprite across, and fades as it shrinks from eight of
      // the page's pixels to three
      let disk = 0.3 * size * frame.scale / max(-view.z, 1e-3) / frame.pixel;
      out.color.a *= smoothstep(3.0, 8.0, disk);
    }
    out.depth = -view.z;
    out.corner = corner;
    out.kind = u32(kind);
    return out;
  }

  // Blends between stops at distances from the middle, as a canvas radial gradient does
  fn gradient(r: f32, stops: array<f32, 6>, colors: array<vec4f, 6>) -> vec4f {
    var at = stops;
    var color = colors;
    for (var i = 1; i < 6; i++) {
      if (r <= at[i]) {
        return mix(color[i - 1], color[i], clamp((r - at[i - 1]) / max(at[i] - at[i - 1], 1e-6), 0.0, 1.0));
      }
    }
    return color[5];
  }

  @fragment
  // A black hole's glow is the light of the hot gas falling into it, so it counts as gas
  fn lightMain(in: Varyings) -> Light {
    let color = shadeSprite(in);
    return split(color.rgb * color.a, select(0.0, 1.0, in.kind == 0u), in.depth);
  }

  // Sprites drawn straight to the screen, after the light is mapped, are mapped themselves, at the
  // exposure of a young galaxy so markers look the same at any age
  @fragment
  fn screenMain(in: Varyings) -> @location(0) vec4f {
    let color = shadeSprite(in);
    return vec4f(encode(aces(color.rgb / 0.6)), color.a);
  }

  fn shadeSprite(in: Varyings) -> vec4f {
    if (in.kind == 3u) {
      // A core about two pixels across and a spike along each axis about one pixel thick, both
      // measured in the page's pixels, the spikes fading toward their tips
      let along = abs(in.corner);
      let across = along * in.half;
      let core = exp(-dot(across, across) / 2.0);
      let spikes = (1.0 - along.x) * (1.0 - along.x) * exp(-across.y * across.y * 2.0)
        + (1.0 - along.y) * (1.0 - along.y) * exp(-across.x * across.x * 2.0);
      return vec4f(in.color.rgb * min(core + 0.6 * spikes, 1.0), in.color.a);
    }
    let r = length(in.corner);
    if (r > 1.0) {
      discard;
    }
    var shade: vec4f;
    if (in.kind == 0u) {
      shade = gradient(
        r,
        array(0.0, 0.25, 1.0, 1.0, 1.0, 1.0),
        array(vec4f(1.0), vec4f(1.0, 1.0, 1.0, 0.6), vec4f(1.0, 1.0, 1.0, 0.0), vec4f(0.0), vec4f(0.0), vec4f(0.0)),
      );
    } else {
      shade = gradient(
        r,
        array(0.0, 0.3, 0.36, 0.46, 0.7, 1.0),
        array(
          vec4f(0.0, 0.0, 0.0, 1.0),
          vec4f(0.0, 0.0, 0.0, 1.0),
          vec4f(1.0, 0.87, 0.65, 1.0),
          vec4f(1.0, 0.31, 0.04, 0.9),
          vec4f(1.0, 0.1, 0.01, 0.25),
          vec4f(1.0, 0.045, 0.004, 0.0),
        ),
      );
    }
    return vec4f(shade.rgb * in.color.rgb, shade.a * in.color.a);
  }
`;

// Light adds up in linear color in half float targets, which can hold far more than white. This
// pass bends the light from behind the black hole by the lens equation of a point mass, adds the
// light from in front, exposes it, maps it to what a screen shows and encodes it as sRGB. Lit gas
// is then shown in a few coarse steps blended by an ordered dither, while the dark stays smooth,
// so light looks crunchy and shadow soft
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


  // A triangle that covers the screen
  @vertex
  fn vertexMain(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
    let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
    return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
  }

  @fragment
  fn fragmentMain(@builtin(position) position: vec4f) -> @location(0) vec4f {
    // Light seen at an angle θ from a point mass left its source at β = θ - θE² / θ, so outside
    // the Einstein radius θE the picture is pushed out and stretched around it, and inside lies a
    // second image turned over. Lensing keeps surface brightness, so each pixel only moves. The
    // bending falls off only as 1 / θ, which would shift the whole picture a little, so it fades
    // out between two and four Einstein radii and leaves the rest of the galaxy where it is
    var at = position.xy;
    var fade = 1.0;
    let radius = frame.lensRadius;
    if (radius > 0.0) {
      let lens = vec2f(frame.lensX, frame.lensY);
      let apart = at - lens;
      let apartLength = length(apart);
      let bend = radius * radius / max(apartLength * apartLength, 1e-6);
      let source = apart * (1.0 - bend * (1.0 - smoothstep(2.0 * radius, 4.0 * radius, apartLength)));
      // The inner image holds light from ever farther away the nearer the middle. Light from past
      // the lensed zone is taken from its edge and dimmed with how much farther it came from, so
      // the middle darkens to the faint sky
      if (apartLength < radius) {
        let reach = min(4.0 * radius, 0.5 * min(frame.viewport.x, frame.viewport.y));
        fade = min(1.0, reach / max(length(source), 1e-6));
      }
      at = lens + source * fade;
    }
    let edge = frame.viewport - 1.0;
    let bent = thick(textureLoad(behind, vec2i(clamp(at, vec2f(0.0), edge)), 0)) * fade;
    let mapped = bent + thick(textureLoad(front, vec2i(position.xy), 0));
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
    let block = vec2u(position.xy / (2.0 * frame.pixel)) % 4u;
    let threshold = (bayer[block.y * 4u + block.x] + 0.5) / 16.0;
    let stepped = floor(brightness * steps + threshold) / steps;
    return vec4f(min(color * stepped / max(brightness, 1e-4), vec3f(1.0)), 1.0);
  }
`;

// Each sprite is nine numbers in a row: its position, its size, its color and opacity, and its kind
export const SPRITE_STRIDE = 9;
export type SpriteBatch = { data: Float32Array; count: number; buffer: GPUBuffer };
type PointLayer = { buffer: GPUBuffer; group: GPUBindGroup; count: number; visible: boolean };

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

  const frameBuffer = device.createBuffer({
    size: 176,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const uniformLayout = (visibility: number) =>
    device.createBindGroupLayout({ entries: [{ binding: 0, visibility, buffer: {} }] });
  const frameLayout = uniformLayout(GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT);
  const layerLayout = uniformLayout(GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT);
  const frameGroup = device.createBindGroup({
    layout: frameLayout,
    entries: [{ binding: 0, resource: { buffer: frameBuffer } }],
  });

  const pointModule = device.createShaderModule({ code: pointCode });
  const pointPipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layerLayout] }),
    vertex: {
      module: pointModule,
      buffers: [
        {
          arrayStride: STRIDE * 4,
          stepMode: 'instance',
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
            { shaderLocation: 2, offset: 24, format: 'float32' },
          ],
        },
      ],
    },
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
    const uniforms = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(
      uniforms,
      0,
      new Float32Array([smallest, sharpness, square ? 1 : 0, gas ? 1 : 0])
    );
    return {
      // Particles are only made at the start, so no kind of matter outgrows them all
      buffer: device.createBuffer({
        size: (DARK_MATTER_COUNT + GAS_COUNT) * STRIDE * 4,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      }),
      group: device.createBindGroup({
        layout: layerLayout,
        entries: [{ binding: 0, resource: { buffer: uniforms } }],
      }),
      count: 0,
      visible: true,
    };
  }

  const spriteModule = device.createShaderModule({ code: spriteCode });
  const spritePipeline = (blend: GPUBlendState, entryPoint: string, targets: GPUTextureFormat[]) =>
    device.createRenderPipeline({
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
              { shaderLocation: 3, offset: 32, format: 'float32' },
            ],
          },
        ],
      },
      fragment: {
        module: spriteModule,
        entryPoint,
        targets: targets.map((target) => ({ format: target, blend })),
      },
      primitive: { topology: 'triangle-strip' },
    });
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
    frameData: new Float32Array(44),
    pointPipeline,
    layers: {
      darkMatter: createLayer(1.5, 2, true),
      gas: createLayer(1, 3, false, true),
      nebulae: createLayer(1, 3, false),
      stars: createLayer(2, 2, true),
    },
    // Glows add their light before the lens bends it. Black holes cover what is behind them, drawn
    // on the screen after the lens so the lens does not bend its own marker
    glowPipeline: spritePipeline(additive, 'lightMain', [format, format]),
    coverPipeline: spritePipeline(
      {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      },
      'screenMain',
      [screen]
    ),
    // How much light is scaled before it is mapped to the screen, set by the frontend
    exposure: 1 / 0.6,
    // Where the black hole that bends light is, and its Einstein radius, in kiloparsecs. A radius
    // of zero bends nothing
    lens: { x: 0, y: 0, z: 0, radius: 0 },
    glows: spriteBatch(),
    covers: spriteBatch(),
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

/** Adds a sprite to a batch, growing it when full. */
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
  opacity: number,
  kind: number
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
  data[at] = x;
  data[at + 1] = y;
  data[at + 2] = z;
  data[at + 3] = size;
  data[at + 4] = r;
  data[at + 5] = g;
  data[at + 6] = b;
  data[at + 7] = opacity;
  data[at + 8] = kind;
}

/**
 * Puts the lens on the screen, in pixels, and its distance in front of the camera, or turns it off
 * when it is behind the camera.
 */
function placeLens(renderer: Renderer, camera: Camera) {
  const { frameData, canvas, lens } = renderer;
  const { view, projection } = camera;
  // Into the camera's frame, then onto the screen, with matrices stored column by column
  const point = [lens.x, lens.y, lens.z, 1];
  const seen = [0, 0, 0, 0];
  const clip = [0, 0, 0, 0];
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) seen[row] += view[column * 4 + row] * point[column];
  }
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++)
      clip[row] += projection[column * 4 + row] * seen[column];
  }
  frameData[37] = (clip[0] / clip[3] / 2 + 0.5) * canvas.width;
  frameData[38] = (0.5 - clip[1] / clip[3] / 2) * canvas.height;
  // The lens only shows up close, its radius easing in from nothing at 12 kiloparsecs to full at 4
  const near = Math.min(Math.max((12 + seen[2]) / 8, 0), 1);
  const ease = near * near * (3 - 2 * near);
  frameData[39] = clip[3] > 0 ? (ease * lens.radius * frameData[34]) / -seen[2] : 0;
  frameData[40] = -seen[2];
}

/**
 * Draws the particle layers and the glows over them, bends and maps the light they add up to onto
 * the screen, then draws the black holes over it.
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
  frameData[41] = renderer.exposure;
  device.queue.writeBuffer(renderer.frameBuffer, 0, frameData);
  for (const batch of [renderer.glows, renderer.covers]) {
    if (batch.count > 0) {
      device.queue.writeBuffer(batch.buffer, 0, batch.data, 0, batch.count * SPRITE_STRIDE);
    }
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
    pass.setVertexBuffer(0, layer.buffer);
    pass.draw(4, layer.count);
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
  if (renderer.covers.count > 0) {
    tone.setPipeline(renderer.coverPipeline);
    tone.setVertexBuffer(0, renderer.covers.buffer);
    tone.draw(4, renderer.covers.count);
  }
  tone.end();
  device.queue.submit([encoder.finish()]);
  renderer.glows.count = 0;
  renderer.covers.count = 0;
}
