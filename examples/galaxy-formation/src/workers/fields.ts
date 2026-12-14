import { f64, i32 } from 'koota';

// The same traits work on a single thread when the page lacks cross-origin isolation.
export function sharedF64(value: number) {
  return typeof SharedArrayBuffer === 'undefined' ? f64(value) : f64.shared(value);
}

export function sharedI32(value: number) {
  return typeof SharedArrayBuffer === 'undefined' ? i32(value) : i32.shared(value);
}
