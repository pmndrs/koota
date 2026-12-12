import { MAX_RADIUS, SPEED } from '../../bodies/config';
import { getMaxPixelRatio, viewHeight } from '../viewport';
import shader from './bodies.wgsl?raw';

export async function createRenderer(
  canvas: HTMLCanvasElement,
  device: GPUDevice,
  maxBodies: number
) {
  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('This browser could not create a WebGPU canvas.');
  const format = navigator.gpu.getPreferredCanvasFormat();
  const targetFormat: GPUTextureFormat =
    format === 'bgra8unorm' ? 'bgra8unorm-srgb' : 'rgba8unorm-srgb';
  context.configure({ device, format, viewFormats: [targetFormat] });

  const module = device.createShaderModule({ code: shader });
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'vertex',
      constants: {
        radiusScale: MAX_RADIUS / 1.5 / 60,
        speedScale: Math.sqrt(SPEED) / 8,
        repulsorStart: maxBodies,
      },
      buffers: [
        {
          arrayStride: 8,
          stepMode: 'instance',
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
        },
        {
          arrayStride: 8,
          stepMode: 'instance',
          attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x2' }],
        },
        {
          arrayStride: 4,
          stepMode: 'instance',
          attributes: [{ shaderLocation: 2, offset: 0, format: 'float32' }],
        },
      ],
    },
    fragment: { module, entryPoint: 'fragment', targets: [{ format: targetFormat }] },
    multisample: { count: 4 },
  });

  const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;
  // Repulsors occupy a separate range so a count change leaves their first instance fixed.
  const maxRepulsors = 200;
  const capacity = maxBodies + maxRepulsors;
  const positions = device.createBuffer({ size: capacity * 8, usage });
  const velocities = device.createBuffer({ size: capacity * 8, usage });
  const radii = device.createBuffer({ size: capacity * 4, usage });
  const view = device.createBuffer({
    size: 8,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const camera = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: view } }],
  });

  let target: GPUTexture;
  let targetView: GPUTextureView;
  function resize() {
    const { innerWidth: width, innerHeight: height } = window;
    const ratio = Math.min(1, getMaxPixelRatio(width, height));
    canvas.width = Math.max(1, Math.floor(width * ratio));
    canvas.height = Math.max(1, Math.floor(height * ratio));
    target?.destroy();
    target = device.createTexture({
      size: [canvas.width, canvas.height],
      sampleCount: 4,
      format: targetFormat,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    targetView = target.createView();
    device.queue.writeBuffer(
      view,
      0,
      new Float32Array([2 / (viewHeight * (width / height)), 2 / viewHeight])
    );
  }

  resize();
  window.addEventListener('resize', resize);
  void device.lost.then(() => window.removeEventListener('resize', resize));
  return {
    device,
    context,
    pipeline,
    positions,
    velocities,
    radii,
    maxBodies,
    maxRepulsors,
    bodyCount: 0,
    repulsorCount: 0,
    camera,
    targetFormat,
    get targetView() {
      return targetView;
    },
  };
}
