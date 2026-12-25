import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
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
    import {system as scope} from 'koota'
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
    writeFileSync(join(root, 'scene.ts'), 'export const world = { onChange(fn) {} }');
    writeFileSync(join(root, 'events.ts'), "import {world} from './scene'; world.onChange(() => {})");
    writeFileSync(join(root, 'mixed.ts'), declaration + '\nexport const limit = 5');
    writeFileSync(
      join(root, 'factory.ts'),
      `
      import {createWorld} from 'koota'
      export function createGame() {
        return createWorld()
      }
    `
    );
    writeFileSync(
      join(root, 'setup.ts'),
      "import {createWorld} from 'koota'; import {limit} from './mixed'; export const world = createWorld(); world.limit = limit"
    );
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
      expect(mixed).toContain('.commit(["limit"])');
      expect(await transform('/plain.ts')).not.toContain('__koota');
      expect(await transform('/events.ts')).not.toContain('__koota');
      const ssr = await server.environments.ssr.transformRequest('/system.ts');
      expect(ssr!.code).not.toContain('__koota');
    } finally {
      await server.close();
    }
  });

  it('keeps breakpoints and errors on the lines the author wrote', async () => {
    const server = await createServer({ ...config, server: { middlewareMode: true, ws: false } });
    try {
      const { code, map } = (await server.transformRequest('/system.ts'))!;
      const lines = code.split('\n');
      const line = lines.findIndex((text) => text.includes('world.id + dt'));
      const column = lines[line].indexOf('world.id + dt');
      const trace = new TraceMap(map as ConstructorParameters<typeof TraceMap>[0]);
      const written = declaration.split('\n');
      const writtenLine = written.findIndex((text) => text.includes('world.id + dt'));
      expect(originalPositionFor(trace, { line: line + 1, column })).toMatchObject({
        line: writtenLine + 1,
        column: written[writtenLine].indexOf('world.id + dt'),
      });
    } finally {
      await server.close();
    }
  });

  it('treats a function that creates a world as an ordinary function', async () => {
    const server = await createServer({ ...config, server: { middlewareMode: true, ws: false } });
    try {
      const factory = await server.transformRequest('/factory.ts');
      expect(factory!.code).not.toContain('__koota');
      const setup = await server.transformRequest('/setup.ts');
      expect(setup!.code).toContain('.wrap("world", "createWorld"');
      expect(setup!.code).toContain('.restartWorld(["koota","./mixed"].filter(');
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
