import type { WorldConfig } from './src/build/index.ts';

export default {
  source: 'tests/world',
  memory: 8 << 20,
} satisfies WorldConfig;
