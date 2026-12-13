import { PARTICLE_COUNT } from '../../particles/config';
import { getViewport, viewHeight } from '../viewport';
import shader from './confetti.wgsl?raw';

export function createVertexBuffers(device: GPUDevice, capacity: number) {
  const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;
  return {
    capacity,
    positions: device.createBuffer({ size: Math.max(4, capacity * 12), usage }),
    sizes: device.createBuffer({ size: Math.max(4, capacity * 4), usage }),
    colors: device.createBuffer({ size: Math.max(4, capacity * 4), usage }),
  };
}

export async function createRenderer(canvas: HTMLCanvasElement, device: GPUDevice) {
  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('This browser could not create a WebGPU canvas.');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format });

  const module = device.createShaderModule({ code: shader });
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'vertex',
      buffers: [
        {
          stepMode: 'instance',
          arrayStride: 12,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
        },
        {
          stepMode: 'instance',
          arrayStride: 4,
          attributes: [{ shaderLocation: 1, offset: 0, format: 'float32' }],
        },
        {
          stepMode: 'instance',
          arrayStride: 4,
          attributes: [{ shaderLocation: 2, offset: 0, format: 'unorm8x4' }],
        },
      ],
    },
    fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
    primitive: { topology: 'triangle-strip' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
  });

  const view = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const camera = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: view } }],
  });

  let depth: GPUTexture;
  let depthView: GPUTextureView;
  function resize() {
    const { width, height, pixelRatio } = getViewport();
    canvas.width = Math.max(1, Math.floor(width * pixelRatio));
    canvas.height = Math.max(1, Math.floor(height * pixelRatio));
    depth?.destroy();
    depth = device.createTexture({
      size: [canvas.width, canvas.height],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    depthView = depth.createView();
    const viewWidth = (viewHeight * width) / height;
    device.queue.writeBuffer(
      view,
      0,
      new Float32Array([2 / viewWidth, 2 / viewHeight, 2 / width, 2 / height])
    );
  }
  resize();
  window.addEventListener('resize', resize);
  void device.lost.then(() => window.removeEventListener('resize', resize));

  return {
    device,
    context,
    pipeline,
    camera,
    get depthView() {
      return depthView;
    },
    buffers: createVertexBuffers(device, PARTICLE_COUNT),
    count: 0,
  };
}
