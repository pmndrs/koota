import { defineConfig } from 'tsdown';
import inlineFunctions from 'unplugin-inline-functions/rolldown';

const entry = [
  'src/index.ts',
  'src/isolated.ts',
  'src/compiler.ts',
  'src/react.ts',
  'src/vite.ts',
  'src/vite-client.ts',
];

export default defineConfig((options) => ({
  entry,
  tsconfig: '../tsconfig-publish.json',
  format: ['esm', 'cjs'],
  fixedExtension: false,
  // Force emitting "use strict" for all output
  // Not all bundlers and frameworks are capable of correctly transforming esm
  // to cjs output and koota requires strict mode to be enabled for the code to
  // be sound. The "use strict" directive has no ill effect when running in an
  // esm environment, while bringing the extra guarantee of ensuring strict mode
  // is used in non-conformant environments.
  // See https://262.ecma-international.org/5.1/#sec-C for more details.
  banner: () => ({ js: '"use strict";' }),
  // Leave private replacement modules with the Vite client.
  // Keep the runtime in one chunk. An entry that held core code of its own would make the chunk
  // export the constants that code reads, and an exported binding is never constant folded.
  outputOptions: {
    codeSplitting: {
      groups: [
        {
          name: 'core',
          test: /packages[\\/]core[\\/]src[\\/].*(?<![\\/]replace)(?<!\.d)\.ts$/,
        },
      ],
    },
  },
  // The compiler entry is for the code the Vite plugin writes, which needs no types, and an
  // editor that finds none offers none of its names.
  dts: { entry: entry.filter((file) => file !== 'src/compiler.ts') },
  plugins: [inlineFunctions({ include: ['src/**/*.{js,ts,jsx,tsx}'], define: options.define })],
}));
