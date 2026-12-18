import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { koota } from '../src/index';

describe('Vite transforms', () => {
  const root = mkdtempSync(join(tmpdir(), 'koota-transform-'));
  const config = {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [koota()],
  };
  const declaration = `
    import {system as scope} from 'koota/isolated'
    export default scope((world, dt: number) => world.id + dt)
  `;
  beforeAll(() => {
    mkdirSync(join(root, 'node_modules'));
    symlinkSync(
      resolve(import.meta.dirname, '../../publish'),
      join(root, 'node_modules/koota'),
      'dir'
    );
    writeFileSync(join(root, 'system.ts'), declaration);
    writeFileSync(join(root, 'mixed.ts'), declaration + '\nexport const limit = 5');
    writeFileSync(
      join(root, 'plain.ts'),
      `
      import {trait} from 'koota'
      const system = (fn) => fn
      export const step = system(world => world.spawn(trait()))
    `
    );
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('accepts only Koota modules and leaves unrelated calls alone', async () => {
    const server = await createServer({ ...config, server: { middlewareMode: true, ws: false } });
    try {
      const transform = async (file: string) => (await server.transformRequest(file))!.code;
      expect(await transform('/system.ts')).toContain('import.meta.hot.accept()');
      const mixed = await transform('/mixed.ts');
      expect(mixed).toContain('.wrap("default", "system"');
      expect(mixed).not.toContain('import.meta.hot.accept()');
      expect(await transform('/plain.ts')).not.toContain('__koota');
      const ssr = await server.environments.ssr.transformRequest('/system.ts');
      expect(ssr!.code).not.toContain('__koota');
    } finally {
      await server.close();
    }
  });

  it('respects disabled HMR', async () => {
    const server = await createServer({
      ...config,
      server: { middlewareMode: true, hmr: false, ws: false },
    });
    try {
      const result = await server.transformRequest('/system.ts');
      expect(result!.code).not.toContain('__koota');
    } finally {
      await server.close();
    }
  });

  it('does not include the runtime in a production build', async () => {
    const result = await build({
      ...config,
      build: {
        write: false,
        minify: false,
        lib: { entry: join(root, 'system.ts'), formats: ['es'] },
        rolldownOptions: { external: ['koota/isolated'] },
      },
    });
    for (const bundle of [result].flat()) {
      if ('output' in bundle) {
        const code = bundle.output[0].code;
        expect(code).toContain('koota/isolated');
        expect(code).not.toContain('koota/vite/client');
      }
    }
  });
});
