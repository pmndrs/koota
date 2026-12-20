import { koota } from 'koota/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  appType: 'mpa',
  plugins: [koota({ isolated: true })],
  build: { rolldownOptions: { input: ['index.html', 'webgpu/index.html'] } },
});
