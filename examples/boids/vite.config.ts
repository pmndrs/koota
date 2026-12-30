import { koota } from 'koota/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  appType: 'mpa',
  plugins: [koota()],
  build: { rolldownOptions: { input: ['index.html', 'pixi3d/index.html', 'webgpu/index.html'] } },
  server: {
    headers: {
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
});
