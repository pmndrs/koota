import { defineConfig } from 'vitest/config';
import { kootaWorld } from './src/vite.ts';

export default defineConfig({
  plugins: [kootaWorld()],
});
