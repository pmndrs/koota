// @vitest-environment node
import { createRequire } from 'node:module';
import { expect, it, vi } from 'vitest';
import { hasEntity } from './dist/compiler.js';
import { createWorld } from './dist/index.js';
import manifest from './package.json' with { type: 'json' };

it('publishes what compiled code calls as an entry that shares the copy of core', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const world = createWorld();
  const entity = world.spawn();
  expect(hasEntity(world, entity)).toBe(true);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();

  const require = createRequire(import.meta.url);
  expect(manifest.publishConfig.exports['./compiler'].import.default).toBe('./dist/compiler.js');
  expect(manifest.files).toContain('compiler');
  expect(require('./compiler/package.json').module).toBe('../dist/compiler.js');
});
