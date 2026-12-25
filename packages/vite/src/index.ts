import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import type { DefinitionMeta } from '@koota/core';
import { walk } from 'estree-walker';
import { getLocator } from 'locate-character';
import { parseSync, type ESTree, type Plugin } from 'vite';
import { applyEdits, type Edit } from './apply-edits';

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

/** Keep Koota declarations alive across client updates in the Vite development server. */
export function koota(): Plugin {
  const activeModules = new Map<string, 'startup' | 'live'>();
  return {
    name: 'koota',
    apply: 'serve',
    enforce: 'post',
    // The injected client and application must share the same ESM core from the first request.
    configEnvironment(name) {
      if (name === 'client') return { optimizeDeps: { exclude: ['koota'] } };
    },
    applyToEnvironment(environment) {
      return environment.config.consumer === 'client' && environment.config.server.hmr !== false;
    },
    configureServer(server) {
      // Keep the reload local to the page or worker that requested it.
      server.environments.client.hot.on('koota:reload', (_, client) => {
        client.send({ type: 'full-reload', path: '*' });
      });
    },
    resolveId(id) {
      if (id === 'virtual:koota-vite-client')
        return createRequire(import.meta.url).resolve('#koota-vite-client');
    },
    watchChange(id, { event }) {
      if (event === 'delete') activeModules.delete(id);
    },
    // A self-accepted module runs before Vite calls its accept handler. Stop startup
    // edits here so only clients running this module can decide when to restart.
    hotUpdate({ modules }) {
      const startup = modules.filter((mod) => mod.id && activeModules.get(mod.id) === 'startup');
      if (!startup.length) return;
      for (const mod of startup)
        this.environment.hot.send({ type: 'custom', event: `koota:world:${mod.id}` });
      return modules.filter((mod) => !startup.includes(mod));
    },
    async transform(code, id, options) {
      const file = id.split('?')[0];
      if (options?.ssr || file.includes('/node_modules/') || !/\.[cm]?[jt]sx?$/.test(file)) return;
      // An edit can remove the last subscription from a module.
      const active = activeModules.has(id);
      if (!active && !code.includes('koota') && !code.includes('.on')) return;
      // TypeScript and framework transforms may have moved the call before this plugin runs.
      let map: TraceMap | undefined;
      let locate: ReturnType<typeof getLocator> | undefined;
      const program = this.parse(code);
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
      const result = transformModule(code, program, id, active, worlds, (offset) => {
        map ??= new TraceMap({ ...this.getCombinedSourcemap(), version: 3 }, file);
        locate ??= getLocator(code, { offsetLine: 1 });
        const { line, column } = locate(offset)!;
        const original = originalPositionFor(map, { line, column });
        if (original.source === null) return { file, line, column };
        return { file: original.source, line: original.line, column: original.column };
      });
      if (!result) return;
      activeModules.set(id, result.startup ? 'startup' : 'live');
      return { code: result.code, map: result.map };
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

function factories(program: ESTree.Program) {
  const bindings = new Map<string, string>();
  const namespaces = new Set<string>();
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration') continue;
    const source = node.source.value;
    if (source !== 'koota' && source !== 'koota/isolated') continue;
    for (const spec of node.specifiers) {
      const local = spec.local.name;
      if (spec.type === 'ImportNamespaceSpecifier') namespaces.add(local);
      if (spec.type === 'ImportSpecifier' && spec.imported.type === 'Identifier')
        bindings.set(local, spec.imported.name);
    }
  }

  return (callee: ESTree.CallExpression['callee']) => {
    return callee.type === 'Identifier'
      ? bindings.get(callee.name)
      : callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          namespaces.has(callee.object.name)
        ? property(callee)
        : undefined;
  };
}

/** A named world import alone says nothing about who owns its subscriptions. */
async function exportsWorld(id: string) {
  if (id.includes('/node_modules/') || !/\.[cm]?[jt]sx?$/.test(id)) return false;
  const source = await readFile(id, 'utf8').catch(() => '');
  if (!source.includes('koota')) return false;
  const { program } = parseSync(id, source);
  const factory = factories(program);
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

function transformModule(
  code: string,
  program: ESTree.Program,
  id: string,
  active: boolean,
  worlds: Set<string>,
  sourceAt: (offset: number) => DefinitionMeta['source']
) {
  const factory = factories(program);
  const managed = new Set<string>();
  const queries = new Set<string>();
  const exported: string[] = [];
  let scope = '__koota';
  while (code.includes(scope)) scope += '_';
  const edits: Edit[] = [];
  const replace = (start: number, end: number, text: string) => edits.push({ start, end, text });
  const insert = (offset: number, text: string) => replace(offset, offset, text);
  insert(
    0,
    `import { begin as ${scope}Begin } from "virtual:koota-vite-client";\nconst ${scope} = ${scope}Begin(import.meta.hot, import.meta.url);\n`
  );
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
        'createQuery',
        'createAdded',
        'createChanged',
      ].includes(kind)
    )
      return;
    if (storage !== undefined) {
      if (kind !== 'trait') return;
      replace(call.end, expression.end, '');
    }
    if (kind === 'createQuery') queries.add(name);
    managed.add(name);
    const original = code.slice(callee.start, callee.end);
    const source = JSON.stringify(sourceAt(callee.start));
    replace(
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
      /^on(Add|Remove|Change|Enter|Exit|Transition|EntitySpawn|EntityDestroy|TraitRegistered)$/.test(
        method
      )
    ) {
      replace(callee.start, callee.end, `${scope}.listen(${callee.object.name}, "${method}")`);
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
        insert(start, `${scope}.query(() => `);
        insert(end, ')');
      },
    });
  }
  const others = exported.filter((name) => !managed.has(name));
  const accepts = code.includes('import.meta.hot.accept');
  // Other exports leave the module's edits to its importers. Name them when that happens.
  const mixed =
    !startup && !accepts && (others.length > 0 || !boundary) && others.length < exported.length;
  insert(code.length, `\n${scope}.commit(${mixed ? JSON.stringify(others) : ''});\n`);
  if (startup) {
    // Keep the startup module cached when an imported definition accepts its own edit.
    // A dependency update that reaches startup needs a fresh game. Vite passes the
    // modules that changed, in the order of the imports.
    const imports = JSON.stringify(
      program.body.flatMap((node) => (node.type === 'ImportDeclaration' ? [node.source.value] : []))
    );
    insert(
      code.length,
      `import.meta.hot.accept(${imports}, (modules) => ${scope}.restartWorld(${imports}.filter((_, i) => modules[i])));\n`
    );
    insert(
      code.length,
      `import.meta.hot.on(${JSON.stringify('koota:world:' + id)}, () => ${scope}.restartWorld());\n`
    );
  } else if (boundary && others.length === 0 && !accepts)
    insert(code.length, 'if (import.meta.hot) import.meta.hot.accept();\n');
  return { ...applyEdits(code, edits), startup };
}
