// A page without cross-origin isolation can still run the same systems on one thread.
const BufferType = typeof SharedArrayBuffer === 'undefined' ? ArrayBuffer : SharedArrayBuffer;

export function doubles(length: number): Float64Array {
  return new Float64Array(new BufferType(length * Float64Array.BYTES_PER_ELEMENT));
}

export function indices(length: number): Int32Array {
  return new Int32Array(new BufferType(length * Int32Array.BYTES_PER_ELEMENT));
}
