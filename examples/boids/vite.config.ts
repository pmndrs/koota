import { defineConfig } from 'vite';

export default defineConfig({
  appType: 'mpa',
  build: { rolldownOptions: { input: ['index.html', 'webgpu/index.html'] } },
  server: {
    headers: {
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
});
