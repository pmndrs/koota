import { svelte } from '@sveltejs/vite-plugin-svelte';
import react from '@vitejs/plugin-react';
import { koota } from 'koota/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  appType: 'mpa',
  plugins: [react(), svelte(), koota()],
  build: {
    rolldownOptions: {
      input: [
        'index.html',
        'react/index.html',
        'svelte/index.html',
        'pixi3d/index.html',
        'webgpu/index.html',
      ],
    },
  },
  server: {
    headers: {
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
});
