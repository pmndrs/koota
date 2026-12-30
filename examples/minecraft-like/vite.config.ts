import { svelte } from '@sveltejs/vite-plugin-svelte';
import react from '@vitejs/plugin-react';
import { koota } from 'koota/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  appType: 'mpa',
  base: './',
  plugins: [react(), svelte(), koota()],
  build: {
    rolldownOptions: { input: ['index.html', 'svelte/index.html', 'pixi3d/index.html'] },
  },
  resolve: { dedupe: ['three'] },
});
