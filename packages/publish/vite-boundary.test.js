// @vitest-environment node
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import * as vite from './dist/vite.js';
import manifest from './package.json' with { type: 'json' };

it('publishes only the plugin and keeps replacement private to the Vite client', () => {
  const require = createRequire(import.meta.url);
  expect(Object.keys(vite)).toEqual(['koota']);
  expect(Object.keys(require('./dist/vite.cjs'))).toEqual(['koota']);
  expect(
    Object.keys(manifest.publishConfig.exports).filter((path) => path.startsWith('./vite'))
  ).toEqual(['./vite']);
  expect(() => require.resolve('koota/vite/client')).toThrow();
});
