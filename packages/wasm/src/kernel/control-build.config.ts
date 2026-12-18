import path from 'node:path';
import { defineConfig, type UserConfig } from '../../../publish/node_modules/tsdown/dist/index.mjs';
import inlineFunctions from '../../../publish/node_modules/unplugin-inline-functions/dist/rolldown.js';

// Builds the control engine the way Koota is built, with its hot helpers spliced into their
// callers. It lands next to the module and the other files a bench imports.
const config: UserConfig = defineConfig({
  entry: { control: path.join(import.meta.dirname, 'control.ts') },
  outDir: path.join(import.meta.dirname, '../../.kernel'),
  format: ['esm'],
  fixedExtension: false,
  clean: false,
  dts: false,
  plugins: [inlineFunctions({ include: ['**/kernel/control.ts'], budget: false })],
});

export default config;
