import react from '@vitejs/plugin-react';
import { koota } from 'koota/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [react(), koota()],
  resolve: { dedupe: ['three'] },
});
