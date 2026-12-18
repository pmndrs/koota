import type { WorldConfig } from '@koota/wasm/build';

export default {
  // Auto rotation turns Euler angles into a quaternion, which takes sine and cosine.
  dependencies: { libm: '0.2' },
} satisfies WorldConfig;
