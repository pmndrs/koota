import type { World } from 'koota';
import { BOID_COUNT } from '../../boids/config';
import { createBirdColors, getBackgroundColors } from '../colors';
import { createBirdShape, wingRootY } from '../paper-bird';
import { cameraZ, resizeViewport, viewHeight } from '../viewport';
import shader from './boids.wgsl?raw';

function createBuffer(device: GPUDevice, data: BufferSource, usage: GPUBufferUsageFlags) {
  const buffer = device.createBuffer({
    size: data.byteLength,
    usage: usage | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
}

export function createInstanceBuffers(device: GPUDevice, capacity: number) {
  const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;
  return {
    capacity,
    positions: device.createBuffer({ size: capacity * 12, usage }),
    velocities: device.createBuffer({ size: capacity * 12, usage }),
    colors: createBuffer(device, createBirdColors(capacity), GPUBufferUsage.VERTEX),
  };
}

export async function createRenderer(world: World, canvas: HTMLCanvasElement, device: GPUDevice) {
  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('This browser could not create a WebGPU canvas.');
  const format = navigator.gpu.getPreferredCanvasFormat();
  const targetFormat: GPUTextureFormat =
    format === 'bgra8unorm' ? 'bgra8unorm-srgb' : 'rgba8unorm-srgb';
  context.configure({ device, format, viewFormats: [targetFormat] });

  const module = device.createShaderModule({ code: shader });
  const viewLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
    ],
  });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [viewLayout] });
  const targets = [{ format: targetFormat }];
  const multisample = { count: 4 };
  const background = await device.createRenderPipelineAsync({
    layout,
    vertex: { module, entryPoint: 'backgroundVertex' },
    fragment: { module, entryPoint: 'backgroundFragment', targets },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
    multisample,
  });
  const birds = await device.createRenderPipelineAsync({
    layout,
    vertex: {
      module,
      entryPoint: 'birdVertex',
      constants: { wingRootY },
      // The mesh vertex, then the position, velocity and color of each bird.
      buffers: (['vertex', 'instance', 'instance', 'instance'] as const).map(
        (stepMode, shaderLocation) => ({
          stepMode,
          arrayStride: 12,
          attributes: [{ shaderLocation, offset: 0, format: 'float32x3' }],
        })
      ),
    },
    fragment: { module, entryPoint: 'birdFragment', targets },
    primitive: { cullMode: 'back' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
    multisample,
  });

  const { vertices, indices } = createBirdShape();
  const { plum, violet, rose, lilac } = getBackgroundColors();
  // Only the first four floats change per frame. Each color starts on a 16-byte boundary.
  const view = new Float32Array([0, 0, 0, cameraZ]);
  const colors = [plum, violet, rose, lilac].flatMap((rgb) => [...rgb, 0]);
  const uniforms = createBuffer(
    device,
    new Float32Array([...view, ...colors]),
    GPUBufferUsage.UNIFORM
  );
  const camera = device.createBindGroup({
    layout: viewLayout,
    entries: [{ binding: 0, resource: { buffer: uniforms } }],
  });

  let target: GPUTexture;
  let depth: GPUTexture;
  let targetView: GPUTextureView;
  let depthView: GPUTextureView;
  function resize() {
    const { width, height, aspect, pixelRatio } = resizeViewport(world);
    canvas.width = Math.max(1, Math.floor(width * pixelRatio));
    canvas.height = Math.max(1, Math.floor(height * pixelRatio));
    view[0] = 2 / (viewHeight * aspect);
    view[1] = 2 / viewHeight;

    const attachment = {
      size: [canvas.width, canvas.height],
      sampleCount: multisample.count,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    };
    target?.destroy();
    depth?.destroy();
    target = device.createTexture({ ...attachment, format: targetFormat });
    depth = device.createTexture({ ...attachment, format: 'depth24plus' });
    targetView = target.createView();
    depthView = depth.createView();
  }
  resize();
  window.addEventListener('resize', resize);
  void device.lost.then(() => window.removeEventListener('resize', resize));

  return {
    device,
    context,
    background,
    birds,
    view,
    uniforms,
    camera,
    targetFormat,
    get targetView() {
      return targetView;
    },
    get depthView() {
      return depthView;
    },
    vertices: createBuffer(device, vertices, GPUBufferUsage.VERTEX),
    indices: createBuffer(device, indices, GPUBufferUsage.INDEX),
    indexCount: indices.length,
    buffers: createInstanceBuffers(device, BOID_COUNT),
    count: 0,
  };
}
