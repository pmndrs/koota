import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    headers: {
      // Keep shared memory where supported without blocking WebKit's nested module workers.
      'Cross-Origin-Embedder-Policy': 'credentialless',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
});
