import react from '@vitejs/plugin-react';
import { koota } from 'koota/vite';
import { defineConfig } from 'vite';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), koota()],
});
