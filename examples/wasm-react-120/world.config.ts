import type { WorldConfig } from '@koota/wasm/build';

export default {
  // Friction and drag smoothing are frame rate independent, which takes a power function.
  dependencies: { libm: '0.2' },
} satisfies WorldConfig;
