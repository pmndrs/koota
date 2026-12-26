import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { expect } from 'vitest';
import { koota } from '../src/index';

/**
 * Builds a module with the plugin and runs it over the copy of Koota given. The modules it imports
 * are traits.ts, or files by name.
 */
export const compileWith =
  (core: object) =>
  async (
    source: string,
    traits?: string | Record<string, string>,
    optimize: Parameters<typeof koota>[0] extends infer O | undefined
      ? O extends { optimize?: infer V }
        ? V
        : never
      : never = true
  ) => {
    const root = mkdtempSync(join(tmpdir(), 'koota-opt-'));
    try {
      writeFileSync(join(root, 'systems.ts'), source);
      const files = typeof traits === 'string' ? { 'traits.ts': traits } : traits;
      for (const name in files) writeFileSync(join(root, name), files[name]);
      // A package that trait modules can import.
      mkdirSync(join(root, 'node_modules/vectors'), { recursive: true });
      writeFileSync(join(root, 'node_modules/vectors/index.js'), 'export const zero = () => [0, 0];');
      const result = await build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [koota({ optimize })],
        build: {
          write: false,
          minify: false,
          lib: { entry: join(root, 'systems.ts'), formats: ['iife'], name: 'app' },
          rolldownOptions: { external: ['koota'], output: { globals: { koota: 'Koota' } } },
        },
      });
      const bundle = [result].flat()[0];
      if (!('output' in bundle)) throw new Error('Expected a bundle');
      const code = bundle.output[0].code;
      expect(code).not.toContain('koota-vite-client');
      return { code, app: new Function('Koota', code + '\nreturn app')(core) };
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  };
