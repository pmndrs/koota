import type { WorldConfig } from '@koota/wasm/build';

export default {
  // The sim package brings its own Rust, which links into this app's module.
  source: ['src', '../wasm-n-body/src'],
} satisfies WorldConfig;
