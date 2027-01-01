import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createServer, type Plugin } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
      join(root, 'move.ts'),
      `import { system, trait } from 'koota'
       const P = trait({ x: 0 })
       export const move = system(world => world.query(P).each(p => { p.x++ }))`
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

  /** Serves a file with the plugin, and says whether the plugin changed it. */
  async function serve(file: string, { ssr = false, hmr = true } = {}) {
    const run = async (plugins: Plugin[]) => {
      const server = await createServer({
        ...config,
        plugins,
        server: { middlewareMode: true, ws: false, ...(hmr ? {} : { hmr }) },
      });
      try {
        const environment = server.environments[ssr ? 'ssr' : 'client'];
        const { code } = (await environment.transformRequest(file))!;
        const module = await environment.moduleGraph.getModuleByUrl(file);
        return { code, accepts: module!.isSelfAccepting === true };
      } finally {
        await server.close();
      }
    };
    const { code, accepts } = await run([koota()]);
    return { accepts, changed: code !== (await run([])).code };
  }

  it('updates a module in place only when every export is a declaration', async () => {
    expect((await serve('/system.ts')).accepts).toBe(true);
    expect((await serve('/mixed.ts')).accepts).toBe(false);
  });

  it('serves a query of one target defined through a namespace import', async () => {
    writeFileSync(
      join(root, 'children.ts'),
      `import * as ecs from 'koota'
       const ChildOf = ecs.relation()
       const scene = { root: 1 as ecs.Entity }
       export const children = ecs.query(ChildOf(scene.root))`
    );
    expect((await serve('/children.ts')).accepts).toBe(true);
  });

  it('leaves code without declarations, and code for the server, as it is', async () => {
    expect((await serve('/plain.ts')).changed).toBe(false);
    expect((await serve('/events.ts')).changed).toBe(false);
    expect((await serve('/factory.ts')).changed).toBe(false);
    expect((await serve('/system.ts', { ssr: true })).changed).toBe(false);
    expect((await serve('/move.ts', { ssr: true })).changed).toBe(false);
  });

  it('optimizes without HMR', async () => {
    expect((await serve('/system.ts', { hmr: false })).changed).toBe(false);
    expect((await serve('/move.ts', { hmr: false })).changed).toBe(true);
  });

  it('opens source for pages of the app but not for another site', async () => {
    const server = await createServer({ ...config, server: { port: 0, ws: false } });
    try {
      await server.listen();
      const { port } = server.httpServer!.address() as AddressInfo;
      const post = async (origin: string) => {
        const url = `http://localhost:${port}/__koota-editor`;
        return (await fetch(url, { method: 'POST', headers: { origin }, body: 'no link' })).status;
      };
      expect(await post(`http://localhost:${port}`)).toBe(400);
      expect(await post('https://example.com')).toBe(403);
    } finally {
      await server.close();
    }
  });

  it('warns once about a file of traits that imports too much to be followed', async () => {
    const files = {
      'steps.ts': 'export const step = 5',
      'speeds.ts': "import { step } from './steps'\nexport const speed = step",
      'fast.ts': `import { trait } from 'koota'
        import { speed } from './speeds'
        export const Fast = trait({ x: speed })`,
      // The file it takes a type from is not loaded for it.
      'slow.ts': `import { trait } from 'koota'
        import type { speed } from './speeds'
        export const Slow = trait({ x: 0 as typeof speed })`,
      'race.ts': `import { system } from 'koota'
        import { Fast } from './fast'
        import { Slow } from './slow'
        export const race = system(world => world.query(Fast, Slow).length)`,
      'count.ts': `import { system } from 'koota'
        import { Fast } from './fast'
        export const count = system(world => world.query(Fast).length)`,
      'track.ts': "import './race'\nimport './count'",
      // Nothing here could be optimized for the trait.
      'name.ts': "import { Fast } from './fast'\nconsole.log(Fast.id, new Map().get('fast'))",
    };
    for (const [file, code] of Object.entries(files)) writeFileSync(join(root, file), code);
    const warnings = async (entry: string, plugin = koota()) => {
      const messages: string[] = [];
      await build({
        ...config,
        plugins: [plugin],
        build: {
          write: false,
          rolldownOptions: {
            input: join(root, entry),
            // The bundler warns of a slow build too, which says nothing about the code.
            checks: { bundlerTimings: false },
            onwarn: ({ message }) => messages.push(message),
          },
        },
      });
      return messages;
    };
    expect(await warnings('track.ts')).toEqual([
      expect.stringContaining("fast.ts imports './speeds', which imports './steps'"),
    ]);
    expect(await warnings('name.ts')).toEqual([]);
    expect(await warnings('track.ts', koota({ optimize: false }))).toEqual([]);
  });

  it('sends a system to the page again when a change to its traits reaches its code', async () => {
    const body = (schema: string) =>
      `import { trait } from 'koota'\nexport const P = trait(${schema})`;
    writeFileSync(join(root, 'body.ts'), body('{ x: 0, y: 0 }'));
    writeFileSync(
      join(root, 'drift.ts'),
      `import { system } from 'koota'
       import { P } from './body'
       export const drift = system(world => {
         world.query(P).each((p) => { p.x += p.y })
       })`
    );
    // The test reports each change itself, so one change is one update.
    const server = await createServer({
      ...config,
      dev: { preTransformRequests: false },
      server: { middlewareMode: true, ws: false, watch: null },
    });
    try {
      const file = (await server.pluginContainer.resolveId('/body.ts'))!.id;
      const sent: string[][] = [];
      server.environments.client.hot.send = (payload: unknown) => {
        const { type, updates } = payload as { type: string; updates?: { path: string }[] };
        if (type === 'update') sent.push(updates!.map((update) => update.path));
      };
      await server.transformRequest('/body.ts');
      await server.transformRequest('/drift.ts');
      const edit = async (schema: string) => {
        const before = sent.length;
        writeFileSync(file, body(schema));
        server.watcher.emit('change', file);
        await expect.poll(() => sent.length, { timeout: 10_000 }).toBe(before + 1);
        return sent[before];
      };
      // Another default leaves the system's code as it is, so only the trait goes to the page.
      expect(await edit('{ x: 1, y: 0 }')).toEqual(['/body.ts']);
      // The system was compiled to read y from a column, which is gone.
      expect(await edit('{ x: 1 }')).toEqual(['/body.ts', '/drift.ts']);
    } finally {
      await server.close();
    }
  });

  it('tells the code whether the plugin optimized it', async () => {
    writeFileSync(
      join(root, 'flag.ts'),
      `export const optimized = typeof __KOOTA_OPTIMIZED__ !== 'undefined' && __KOOTA_OPTIMIZED__`
    );
    const flags = [];
    for (const plugins of [[koota()], [koota({ optimize: false })], []]) {
      const result = await build({
        ...config,
        plugins,
        build: { write: false, lib: { entry: join(root, 'flag.ts'), formats: ['es'] } },
      });
      const [bundle] = [result].flat();
      if (!('output' in bundle)) throw new Error('Expected a bundle');
      const url = `data:text/javascript,${encodeURIComponent(bundle.output[0].code)}`;
      flags.push((await import(/* @vite-ignore */ url)).optimized);
    }
    expect(flags).toEqual([true, false, false]);
    const server = await createServer({ ...config, server: { middlewareMode: true, ws: false } });
    try {
      const env = await server.transformRequest('/@vite/env');
      expect(env!.code).toMatch(/__KOOTA_OPTIMIZED__["']?\s*:\s*true/);
    } finally {
      await server.close();
    }
  });

  it('turns the development checks into constants for a production build', async () => {
    writeFileSync(
      join(root, 'checks.ts'),
      `export const asserts = typeof __KOOTA_ASSERTS__ === 'undefined' ? 'unset' : __KOOTA_ASSERTS__
       export const warnings = typeof __KOOTA_WARNINGS__ === 'undefined' ? 'unset' : __KOOTA_WARNINGS__`
    );
    const read = async (options: { plugins?: Plugin[]; define?: Record<string, boolean> }) => {
      const result = await build({
        ...config,
        ...options,
        build: { write: false, lib: { entry: join(root, 'checks.ts'), formats: ['es'] } },
      });
      const [bundle] = [result].flat();
      if (!('output' in bundle)) throw new Error('Expected a bundle');
      const url = `data:text/javascript,${encodeURIComponent(bundle.output[0].code)}`;
      const { asserts, warnings } = await import(/* @vite-ignore */ url);
      return [asserts, warnings];
    };
    // Any other build leaves the flags to NODE_ENV as the page loads.
    expect(await read({})).toEqual(['unset', 'unset']);
    vi.stubEnv('NODE_ENV', 'production');
    try {
      expect(await read({})).toEqual([false, false]);
      // A flag the app defines is kept.
      expect(await read({ define: { __KOOTA_ASSERTS__: true } })).toEqual([true, false]);
      expect(await read({ plugins: [] })).toEqual(['unset', 'unset']);
    } finally {
      vi.unstubAllEnvs();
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
        }
      }
    }
  });
});
