import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { text } from 'node:stream/consumers';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import type { DefinitionMeta } from '@koota/core';
import { walk } from 'estree-walker';
import { getLocator } from 'locate-character';
import MagicString from 'magic-string';
import {
  defaultAllowedOrigins,
  parseSync,
  type EnvironmentModuleNode,
  type ESTree,
  type Plugin,
} from 'vite';
import { kootaImports } from './imports.ts';
import type { Optimizations, Source } from './compiler/types.ts';
import { findRunningEditor, openEditorLink } from './running-editor.ts';

type BeforeReloadEvent = CustomEvent<{
  url: string;
  reason: string;
  /** The imports of the module at url that an edit reached, as written there. */
  dependencies?: string[];
}>;

type AfterUpdateEvent = CustomEvent<{
  /** The declarations the save replaced, which are the same objects the app already holds. */
  definitions: readonly object[];
}>;

declare global {
  interface WindowEventMap {
    'koota:beforeReload': BeforeReloadEvent;
    'koota:afterUpdate': AfterUpdateEvent;
  }
  interface WorkerGlobalScopeEventMap {
    'koota:beforeReload': BeforeReloadEvent;
    'koota:afterUpdate': AfterUpdateEvent;
  }
}

/**
 * The optimizations to run, by name. Each is on unless it is false. One that works on what
 * another makes is an option of that one, which takes an object in place of true.
 */
export type OptimizeOptions = Partial<Omit<Optimizations, 'queries' | 'reads'>> & {
  queries?: boolean | { reads?: boolean };
};

/**
 * Enable Koota HMR in development and optimize systems in client builds unless optimize is false.
 * An object turns single optimizations off by name and leaves the rest on.
 */
export function koota({
  optimize: chosen = true,
}: { optimize?: boolean | OptimizeOptions } = {}): Plugin {
  const { queries = true, ...rest } = typeof chosen === 'object' ? chosen : {};
  const on: Optimizations = {
    callbacks: true,
    entities: true,
    spawns: true,
    targets: true,
    lookups: true,
    tuples: true,
    columns: true,
    ...rest,
    queries: queries !== false,
    reads: queries !== false && (queries === true || queries.reads !== false),
  };
  const optimize = chosen !== false && Object.values(on).some(Boolean);
  const activeModules = new Map<string, 'startup' | 'live'>();
  // The other files each module's compiled code was read from, in the dev server.
  const readFrom = new Map<string, Set<string>>();
  // That code as it was last written for each of those modules.
  const written = new WeakMap<EnvironmentModuleNode, string>();
  // Each of those files as it was read, kept until the file changes.
  const sources = new Map<string, Promise<Source | undefined>>();
  return {
    name: 'koota',
    apply: optimize ? undefined : 'serve',
    enforce: 'post',
    // Koota turns its development checks off in production by a flag it reads as it loads, which
    // leaves their code in the bundle. Defined as constants, the bundler removes them. Vite has
    // set NODE_ENV by now, and a flag the app defines itself is left alone.
    config(config, { command }) {
      if (command !== 'build' || process.env.NODE_ENV !== 'production') return;
      const define: Record<string, boolean> = {};
      for (const flag of ['__KOOTA_ASSERTS__', '__KOOTA_WARNINGS__']) {
        if (config.define?.[flag] === undefined) define[flag] = false;
      }
      return { define };
    },
    // The injected client and application must share the same ESM core from the first request.
    // The constant tells code at runtime whether the plugin optimized it. It is undefined in a
    // build the plugin takes no part in.
    configEnvironment(name) {
      if (name === 'client')
        return { define: { __KOOTA_OPTIMIZED__: optimize }, optimizeDeps: { exclude: ['koota'] } };
    },
    applyToEnvironment(environment) {
      return (
        environment.config.consumer === 'client' &&
        (optimize || environment.config.server.hmr !== false)
      );
    },
    // Vite writes each top-level const as a var. V8 builds the value of a const into the code it
    // compiles and has to load a var every time, which keeps it from inlining reads by entity.
    outputOptions(options) {
      if (optimize) return { ...options, topLevelVar: false };
    },
    configureServer(server) {
      // Keep the reload local to the page or worker that requested it.
      server.environments.client.hot.on('koota:reload', (_, client) => {
        client.send({ type: 'full-reload', path: '*' });
      });
      // The devtools ask which editor is open, and post the link of a source to open it there.
      server.middlewares.use(`${server.config.base}__koota-editor`, async (req, res) => {
        if (req.method !== 'POST') return res.end(await findRunningEditor());
        // Another site must not open files through the dev server.
        const { origin = '', host } = req.headers;
        const isOwn = defaultAllowedOrigins.test(origin) || origin.split('://')[1] === host;
        if (!isOwn) res.statusCode = 403;
        else res.statusCode = (await openEditorLink(await text(req))) ? 204 : 400;
        res.end();
      });
    },
    resolveId(id) {
      if (id === 'virtual:koota-vite-client')
        return createRequire(import.meta.url).resolve('#koota-vite-client');
    },
    watchChange(id, { event }) {
      if (event === 'delete') {
        activeModules.delete(id);
        readFrom.delete(id);
      }
      // A file that comes or goes can change where an import of another file leads.
      if (event === 'update') sources.delete(id);
      else sources.clear();
      // A module is compiled again when a file its code was read from changes. The dev server
      // would only patch the old code when the module imports that file.
      if (this.environment.mode !== 'dev') return;
      const graph = this.environment.moduleGraph;
      for (const [reader, files] of readFrom) {
        const mod = files.has(id) && graph.getModuleById(reader);
        if (mod) graph.invalidateModule(mod);
      }
    },
    async hotUpdate({ file, modules }) {
      // A module whose code was read from the changed file is compiled again here. It goes to
      // the page when the code came out different, as if it had been saved itself. The page
      // would otherwise keep running code compiled for what the file used to say.
      const graph = this.environment.moduleGraph;
      const readers: EnvironmentModuleNode[] = [];
      for (const [reader, files] of readFrom) {
        const mod = files.has(file) && graph.getModuleById(reader);
        if (mod) readers.push(mod);
      }
      const differs = await Promise.all(
        readers.map(async (mod) => {
          const before = written.get(mod);
          await this.environment.transformRequest(mod.url).catch(() => {});
          return written.get(mod) !== before;
        })
      );
      const all = new Set([...modules, ...readers.filter((_, index) => differs[index])]);
      // A self-accepted module runs before Vite calls its accept handler. Stop startup
      // edits here so only clients running this module can decide when to restart.
      for (const mod of all) {
        if (!mod.id || activeModules.get(mod.id) !== 'startup') continue;
        this.environment.hot.send({ type: 'custom', event: `koota:world:${mod.id}` });
        all.delete(mod);
      }
      return [...all];
    },
    async transform(code, id, options) {
      const file = id.split('?')[0];
      if (options?.ssr || file.includes('/node_modules/') || !/\.[cm]?[jt]sx?$/.test(file)) return;
      // An edit can leave the module with nothing to compile.
      readFrom.delete(id);
      const hmr = this.environment.mode === 'dev' && this.environment.config.server.hmr !== false;
      // An edit can remove the last subscription from a module.
      const active = activeModules.has(id);
      // A function can use the traits and relations of another module without naming koota.
      const uses =
        optimize &&
        /\.(?:get|has|targetFor|query|queryFirst|lookupAll|spawn|add|remove)\(/.test(code);
      const touches = hmr && /koota|\.(?:get|set|upsert|changed|spawn|add|remove)\(/.test(code);
      if (!code.includes('koota') && !uses && !touches && !(hmr && (active || code.includes('.on'))))
        return;

      const program = this.parse(code, { range: true, preserveParens: false });
      const imports = kootaImports(program);
      const output = new MagicString(code);
      let scope = '__koota';
      while (code.includes(scope)) scope += '_';
      if (uses || (optimize && imports.hasWorldCallback && /query|\.spawn\b/.test(code))) {
        const { compileModule, readSource } = await import('./compiler/compiler.ts');
        // The dev server takes a watched file for an import and would send its edits here as if
        // this module imported it, so there the files are kept for watchChange.
        const files = new Set<string>();
        const serve = this.environment.mode === 'dev';
        if (serve) readFrom.set(id, files);
        const read = (file: string) => {
          if (serve) files.add(file);
          else this.addWatchFile(file);
          let source = sources.get(file);
          if (!source) sources.set(file, (source = readSource(this, file)));
          return source;
        };
        await compileModule(this, id, program, output, scope, imports, on, read);
      }
      if (hmr) {
        // TypeScript and framework transforms may have moved the call before this plugin runs.
        let map: TraceMap | undefined;
        let locate: ReturnType<typeof getLocator> | undefined;
        const worlds = new Set<string>();
        if (code.includes('.on')) {
          for (const node of program.body) {
            if (node.type !== 'ImportDeclaration') continue;
            for (const spec of node.specifiers) {
              if (
                spec.type !== 'ImportSpecifier' ||
                spec.imported.type !== 'Identifier' ||
                spec.imported.name !== 'world'
              )
                continue;
              const source = await this.resolve(node.source.value, id);
              if (source && !source.external && (await exportsWorld(source.id)))
                worlds.add(spec.local.name);
            }
          }
        }
        const kind = transformHmr(
          output,
          program,
          imports.name,
          scope,
          id,
          active,
          worlds,
          (offset) => {
            map ??= new TraceMap({ ...this.getCombinedSourcemap(), version: 3 }, file);
            locate ??= getLocator(code, { offsetLine: 1 });
            const { line, column } = locate(offset)!;
            const original = originalPositionFor(map, { line, column });
            if (original.source === null) return { file, line, column };
            return { file: original.source, line: original.line, column: original.column };
          }
        );
        if (kind) activeModules.set(id, kind);
      }
      if (touches) {
        const { reportEffects } = await import('./effects.ts');
        reportEffects(output, program, imports.name);
      }
      const text = output.toString();
      if (this.environment.mode === 'dev' && readFrom.has(id)) {
        const mod = this.environment.moduleGraph.getModuleById(id);
        if (mod) written.set(mod, text);
      }
      if (output.hasChanged()) return { code: text, map: output.generateMap({ hires: 'boundary' }) };
    },
  };
}

function property(node: ESTree.Expression) {
  if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier')
    return node.property.name;
}

/** Code in a function runs when it is called, not when its module is evaluated. */
function isFunction(node: { type: string }) {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  );
}

/** A named world import alone says nothing about who owns its subscriptions. */
async function exportsWorld(id: string) {
  if (id.includes('/node_modules/') || !/\.[cm]?[jt]sx?$/.test(id)) return false;
  const source = await readFile(id, 'utf8').catch(() => '');
  if (!source.includes('koota')) return false;
  const { program } = parseSync(id, source);
  const factory = kootaImports(program).name;
  return program.body.some((node) => {
    const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
    return (
      declaration?.type === 'VariableDeclaration' &&
      declaration.declarations.some(
        ({ id, init }) =>
          id.type === 'Identifier' &&
          id.name === 'world' &&
          init?.type === 'CallExpression' &&
          factory(init.callee) === 'createWorld'
      )
    );
  });
}

function transformHmr(
  output: MagicString,
  program: ESTree.Program,
  factory: ReturnType<typeof kootaImports>['name'],
  scope: string,
  id: string,
  active: boolean,
  worlds: Set<string>,
  sourceAt: (offset: number) => DefinitionMeta['source']
) {
  const code = output.original;
  const managed = new Set<string>();
  const queries = new Set<string>();
  const exported: string[] = [];
  let boundary = true;
  let listeners = 0;
  let startup = false;
  // A function that creates a world is an ordinary function. Only a call at module scope
  // would set a world up again each time the module is evaluated.
  if (code.includes('createWorld')) {
    walk(program as Parameters<typeof walk>[0], {
      enter(node) {
        if (isFunction(node)) return this.skip();
        if (
          node.type === 'CallExpression' &&
          factory((node as ESTree.CallExpression).callee) === 'createWorld'
        ) {
          startup = true;
          this.skip();
        }
      },
    });
  }

  function wrap(name: string, expression: ESTree.Expression) {
    if (expression.type !== 'CallExpression') return;
    let call = expression;
    let storage: string | undefined;
    if (
      call.callee.type === 'MemberExpression' &&
      property(call.callee) === 'setStorage' &&
      call.callee.object.type === 'CallExpression' &&
      call.arguments.length === 1
    ) {
      const arg = call.arguments[0];
      storage = code.slice(arg.start, arg.end);
      call = call.callee.object;
    }
    const callee = call.callee;
    const kind = factory(callee);
    if (
      !kind ||
      ![
        'system',
        'createActions',
        'createWorld',
        'trait',
        'relation',
        'ordered',
        'machine',
        'identifier',
        'query',
        'createAdded',
        'createChanged',
        'createRemoved',
      ].includes(kind)
    )
      return;
    if (storage !== undefined) {
      if (kind !== 'trait') return;
      output.remove(call.end, expression.end);
    }
    if (kind === 'query') queries.add(name);
    managed.add(name);
    const original = code.slice(callee.start, callee.end);
    const source = JSON.stringify(sourceAt(callee.start));
    output.overwrite(
      callee.start,
      callee.end,
      `${scope}.wrap(${JSON.stringify(name)}, "${kind}", ${original}, ${source}${storage === undefined ? '' : ', ' + storage})`
    );
  }

  // Only manage subscriptions made at module scope. A system or component owns its own effects.
  function subscription(expression: ESTree.Expression) {
    if (expression.type !== 'CallExpression') return;
    const { callee } = expression;
    if (
      callee.type !== 'MemberExpression' ||
      callee.object.type !== 'Identifier' ||
      !worlds.has(callee.object.name)
    )
      return;
    const method = property(callee);
    if (!method) return;
    if (
      /^on(Add|Remove|Change|Enter|Exit|Transition|EntitySpawn|EntityDestroy|TraitRegister)$/.test(
        method
      )
    ) {
      output.overwrite(
        callee.start,
        callee.end,
        `${scope}.listen(${callee.object.name}, "${method}")`
      );
      listeners++;
    }
  }

  for (const statement of program.body) {
    if (statement.type === 'ExportAllDeclaration') boundary = false;
    if (statement.type === 'ExportDefaultDeclaration') {
      const value = statement.declaration;
      if (value.type === 'Identifier') exported.push(value.name);
      else {
        if (value.type === 'CallExpression') wrap('default', value);
        exported.push('default');
      }
      continue;
    }
    const isExport = statement.type === 'ExportNamedDeclaration';
    if (isExport) {
      if (statement.source) boundary = false;
      for (const spec of statement.specifiers)
        if (spec.local.type === 'Identifier') exported.push(spec.local.name);
    }
    const node = isExport ? statement.declaration : statement;
    if (node?.type === 'VariableDeclaration') {
      for (const { id, init } of node.declarations) {
        if (id.type !== 'Identifier' || !init) {
          if (isExport) boundary = false;
          if (isExport && id.type === 'Identifier') exported.push(id.name);
          continue;
        }
        if (isExport) exported.push(id.name);
        wrap(id.name, init);
        subscription(init);
      }
    } else if (node?.type === 'ExpressionStatement') subscription(node.expression);
    else if (isExport && node) {
      boundary = false;
      if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id)
        exported.push(node.id.name);
    }
  }
  if (!startup && !active && !managed.size && !listeners) return;
  // Read pending terms when composing queries. Keep the scope local to each synchronous read
  // so a top-level await never exposes uncommitted terms to the running game.
  if (queries.size) {
    walk(program as Parameters<typeof walk>[0], {
      enter(node) {
        if (isFunction(node)) return this.skip();
        const expression = node as ESTree.Expression;
        let input;
        if (expression.type === 'MemberExpression' && property(expression) === 'parameters')
          input = expression.object;
        if (expression.type === 'CallExpression' && expression.arguments.length === 1) {
          const { callee } = expression;
          if (
            callee.type === 'Identifier' ||
            (callee.type === 'MemberExpression' &&
              !callee.computed &&
              callee.object.type === 'Identifier')
          )
            input = expression.arguments[0];
        }
        if (input?.type !== 'Identifier' || !queries.has(input.name)) return;
        const { start, end } = expression;
        output.prependLeft(start, `${scope}.query(() => `);
        output.appendRight(end, ')');
      },
    });
  }
  output.prepend(
    `import { begin as ${scope}Begin } from "virtual:koota-vite-client";\nconst ${scope} = ${scope}Begin(import.meta.hot, import.meta.url);\n`
  );
  const others = exported.filter((name) => !managed.has(name));
  const accepts = code.includes('import.meta.hot.accept');
  // Other exports leave the module's edits to its importers. Name them when that happens.
  const mixed =
    !startup && !accepts && (others.length > 0 || !boundary) && others.length < exported.length;
  output.append(`\n${scope}.commit(${mixed ? JSON.stringify(others) : ''});\n`);
  if (startup) {
    // Keep the startup module cached when an imported definition accepts its own edit.
    // A dependency update that reaches startup needs a fresh game. Vite passes the
    // modules that changed, in the order of the imports.
    const imports = JSON.stringify(
      program.body.flatMap((node) => (node.type === 'ImportDeclaration' ? [node.source.value] : []))
    );
    output.append(
      `import.meta.hot.accept(${imports}, (modules) => ${scope}.restartWorld(${imports}.filter((_, i) => modules[i])));\n`
    );
    output.append(
      `import.meta.hot.on(${JSON.stringify('koota:world:' + id)}, () => ${scope}.restartWorld());\n`
    );
  } else if (boundary && others.length === 0 && !accepts)
    output.append('if (import.meta.hot) import.meta.hot.accept();\n');
  return startup ? 'startup' : 'live';
}
