import { required, trait } from 'koota';

export const BodyBuffer =
  trait(
    required<{
      matrices: Float32Array<ArrayBuffer>;
      colors: Float32Array<ArrayBuffer>;
      count: number;
    }>()
  );
