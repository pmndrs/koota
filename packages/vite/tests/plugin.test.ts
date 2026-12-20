import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { koota } from '../src/index';

describe('Vite transforms', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'koota-transform-')));
  const config = {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [koota()],
  };
  const declaration = `
    import {system as scope} from 'koota'
    export default scope((world, dt: number) => world.id + dt)
  `;
  beforeAll(() => {
    writeFileSync(
      join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { module: 'esnext', moduleResolution: 'bundler', strict: true },
      })
    );
    mkdirSync(join(root, 'node_modules'));
    symlinkSync(
      resolve(import.meta.dirname, '../../publish'),
      join(root, 'node_modules/koota'),
      'dir'
    );
    writeFileSync(join(root, 'system.ts'), declaration);
    writeFileSync(join(root, 'scene.ts'), 'export const world = { onChange(fn) {} }');
    writeFileSync(join(root, 'events.ts'), "import {world} from './scene'; world.onChange(() => {})");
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
      expect(await transform('/plain.ts')).not.toContain('koota-vite-client');
      expect(await transform('/events.ts')).not.toContain('koota-vite-client');
      const ssr = await server.environments.ssr.transformRequest('/system.ts');
      expect(ssr!.code).not.toContain('__koota');
    } finally {
      await server.close();
    }
  });

  it('keeps isolated compilation on the client when HMR is disabled', async () => {
    writeFileSync(
      join(root, 'game.ts'),
      `
'use client'
      import {createWorld, type Entity} from 'koota'
      const world = createWorld()
      const player: Entity | undefined = world.spawn()
      player.id()
      player?.destroy()
    `
    );
    const server = await createServer({
      ...config,
      server: { middlewareMode: true, hmr: false, ws: false },
    });
    try {
      const result = await server.transformRequest('/game.ts');
      expect(result!.code).not.toContain('koota-vite-client');
      expect(result!.code).toMatch(/world\.destroy\(__kootaEntity\)/);
      // Helper lines go below a directive so it stays first in the file.
      expect(result!.code).toMatch(/^\s*['"]use client['"]/);
      expect(result!.code).toMatch(/import \{ getEntityId as __kootagetEntityId \}/);
      const ssr = await server.environments.ssr.transformRequest('/game.ts');
      expect(ssr!.code).toContain('player?.destroy()');
      expect(ssr!.code).not.toContain('koota:isolated');
    } finally {
      await server.close();
    }
  });

  it('optimizes client systems independently of HMR and leaves SSR alone', async () => {
    writeFileSync(
      join(root, 'move.ts'),
      `import { system, trait } from 'koota'
       const P = trait({ x: 0 })
       export const move = system(world => world.query(P).each(p => { p.x++ }))`
    );
    const server = await createServer({
      ...config,
      plugins: [koota({ optimize: true })],
      server: { middlewareMode: true, hmr: false, ws: false },
    });
    try {
      const client = await server.transformRequest('/move.ts');
      expect(client!.code).toContain('createQuery');
      expect(client!.code).not.toContain('koota-vite-client');
      const ssr = await server.environments.ssr.transformRequest('/move.ts');
      expect(ssr!.code).not.toContain('createQuery');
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
      },
    });
    for (const bundle of [result].flat()) {
      if ('output' in bundle) {
        for (const chunk of bundle.output) {
          if (chunk.type !== 'chunk') continue;
          expect(chunk.code).not.toContain('koota-vite-client');
          expect(chunk.moduleIds).not.toContainEqual(
            expect.stringMatching(/\/(client|replace)\.ts$/)
          );
        }
      }
    }
  });
});
