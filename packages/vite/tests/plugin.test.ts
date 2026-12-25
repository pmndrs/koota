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

  it('optimizes client systems by default, independently of HMR, and leaves SSR alone', async () => {
    writeFileSync(
      join(root, 'move.ts'),
      `import { system, trait } from 'koota'
       const P = trait({ x: 0 })
       export const move = system(world => world.query(P).each(p => { p.x++ }))`
    );
    const server = await createServer({
      ...config,
      server: { middlewareMode: true, hmr: false, ws: false },
    });
    try {
      const client = await server.transformRequest('/move.ts');
      expect(client!.code).toMatch(/create\w*Query/);
      expect(client!.code).not.toContain('koota-vite-client');
      const ssr = await server.environments.ssr.transformRequest('/move.ts');
      expect(ssr!.code).not.toMatch(/create\w*Query/);
    } finally {
      await server.close();
    }
  });

  it('compiles a system again when a file its traits are read from changes', async () => {
    const limits = (imports = '') => `${imports}\nexport const limit = 5`;
    const stats = (imports = '') =>
      `import { trait } from 'koota'\nimport { limit } from './limits'\n${imports}\nexport const P = trait({ x: limit })`;
    writeFileSync(join(root, 'limits.ts'), limits());
    writeFileSync(join(root, 'stats.ts'), stats());
    writeFileSync(
      join(root, 'tally.ts'),
      `import { system } from 'koota'
       import { P } from './stats'
       export const tally = system(world => world.query(P).length)`
    );
    // Only the module asked for is transformed, so each answer is quick on a slow machine.
    const server = await createServer({
      ...config,
      dev: { preTransformRequests: false },
      server: { middlewareMode: true, hmr: false, ws: false },
    });
    try {
      const once = async () =>
        /create\w*Query/.test((await server.transformRequest('/tally.ts'))!.code);
      const edit = async (file: string, code: string, compiled: boolean) => {
        writeFileSync(join(root, file), code);
        server.watcher.emit('change', join(root, file));
        await expect.poll(once, { timeout: 10_000 }).toBe(compiled);
      };
      expect(await once()).toBe(true);
      // A query made when the module loads could run before its trait once the trait's file, or a
      // file that one imports, comes to import the system. Taking the import out brings it back.
      const cycle = "import { tally } from './tally'";
      await edit('limits.ts', limits(cycle), false);
      await edit('limits.ts', limits(), true);
      await edit('stats.ts', stats(cycle), false);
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

  it('keeps a top-level const in an optimized build', async () => {
    for (const optimize of [false, true]) {
      const result = await build({
        ...config,
        plugins: [koota({ optimize })],
        build: {
          write: false,
          minify: false,
          lib: { entry: join(root, 'move.ts'), formats: ['es'] },
          rolldownOptions: { external: ['koota'] },
        },
      });
      const [bundle] = [result].flat();
      if (!('output' in bundle)) throw new Error('Expected a bundle');
      expect(bundle.output[0].code).toMatch(optimize ? /const P = / : /var P = /);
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
