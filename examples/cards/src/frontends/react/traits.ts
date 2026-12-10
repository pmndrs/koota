import { required, trait } from 'koota';

export const CardElement = trait(required<HTMLElement>());

export const SpellRenderer =
  trait(
    required<{
      device: GPUDevice;
      pipeline: GPURenderPipeline;
      format: GPUTextureFormat;
    }>()
  );

export const SpellSurface =
  trait(
    required<{
      context: GPUCanvasContext;
      buffer: GPUBuffer;
      group: GPUBindGroup;
      uniforms: Float32Array<ArrayBuffer>;
      painted: boolean;
    }>()
  );
