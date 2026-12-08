import { MAX_RADIUS } from '../../bodies/config';
import { getMaxPixelRatio, viewHeight } from '../../viewport';
import shader from './bodies.wgsl?raw';

export async function createRenderer(canvas: HTMLCanvasElement, device: GPUDevice, capacity: number) {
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
      constants: { radius: MAX_RADIUS / 1.5 },
      buffers: [
        {
          // Read just the scale and xy translation from each instance matrix.
          arrayStride: 64,
          stepMode: 'instance',
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32' },
            { shaderLocation: 1, offset: 48, format: 'float32x2' },
          ],
        },
        {
          arrayStride: 12,
          stepMode: 'instance',
          attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x3' }],
        },
      ],
    },
    fragment: { module, entryPoint: 'fragment', targets: [{ format: targetFormat }] },
    multisample: { count: 4 },
  });

  const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;
  const matrices = device.createBuffer({ size: capacity * 64, usage });
  const colors = device.createBuffer({ size: capacity * 12, usage });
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
    matrices,
    colors,
    camera,
    targetFormat,
    get targetView() {
      return targetView;
    },
  };
}
