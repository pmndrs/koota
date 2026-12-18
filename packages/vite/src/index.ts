import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import type { DefinitionMeta } from '@koota/core';
import { getLocator } from 'locate-character';
import MagicString from 'magic-string';
import type { ESTree, Plugin } from 'vite';
import { kootaImports } from './imports.ts';

/** Enable Koota HMR in development and optionally optimize systems in client builds. */
export function koota({ optimize = false }: { optimize?: boolean } = {}): Plugin {
  const activeModules = new Set<string>();
  return {
    name: 'koota',
    apply: optimize ? undefined : 'serve',
    enforce: 'post',
    // The injected client and application must share the same ESM core from the first request.
    configEnvironment(name) {
      if (name === 'client') return { optimizeDeps: { exclude: ['koota'] } };
    },
    applyToEnvironment(environment) {
      return (
        environment.config.consumer === 'client' &&
        (optimize || environment.config.server.hmr !== false)
      );
    },
    watchChange(id, { event }) {
      if (event === 'delete') activeModules.delete(id);
    },
    async transform(code, id, options) {
      const file = id.split('?')[0];
      if (options?.ssr || file.includes('/node_modules/') || !/\.[cm]?[jt]sx?$/.test(file)) return;
      // An edit can remove the last subscription from a module.
      const hmr = this.environment.mode === 'dev' && this.environment.config.server.hmr !== false;
      const active = activeModules.has(id);
      if (!code.includes('koota') && !(hmr && (active || code.includes('.on')))) return;
      const program = this.parse(code, optimize ? { range: true, preserveParens: false } : undefined);
      const output = new MagicString(code);
      const imported = kootaImports(program);
      let prefix = '__koota';
      while (code.includes(prefix)) prefix += '_';
      if (optimize && code.includes('query') && imported.hasSystem) {
        const { optimizeSystems } = await import('./optimize.ts');
        await optimizeSystems(this, id, program, output, prefix, imported);
      }
      if (hmr) {
        // TypeScript and framework transforms may have moved the call before this plugin runs.
        let map: TraceMap | undefined;
        let locate: ReturnType<typeof getLocator> | undefined;
        const result = transformModule(code, program, output, prefix, imported, active, (offset) => {
          map ??= new TraceMap({ ...this.getCombinedSourcemap(), version: 3 }, file);
          locate ??= getLocator(code, { offsetLine: 1 });
          const { line, column } = locate(offset)!;
          const original = originalPositionFor(map, { line, column });
          if (original.source === null) return { file, line, column };
          return { file: original.source, line: original.line, column: original.column };
        });
        if (result) activeModules.add(id);
      }
      if (output.hasChanged())
        return { code: output.toString(), map: output.generateMap({ hires: true }) };
    },
  };
}

function property(node: ESTree.Expression) {
  if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier')
    return node.property.name;
}

function transformModule(
  code: string,
  program: ESTree.Program,
  output: MagicString,
  scope: string,
  imported: ReturnType<typeof kootaImports>,
  active: boolean,
  sourceAt: (offset: number) => DefinitionMeta['source']
) {
  const worlds = new Set<string>();
  const managed = new Set<string>();
  const exported: string[] = [];
  let boundary = true;
  let listeners = 0;
  const setupCounts = new Map<string, number>();

  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration') continue;
    for (const spec of node.specifiers) {
      const local = spec.local.name;
      if (
        spec.type === 'ImportSpecifier' &&
        spec.imported.type === 'Identifier' &&
        spec.imported.name === 'world'
      )
        worlds.add(local);
    }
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
    const kind = imported.name(callee);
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
      output.remove(call.end, expression.end);
    }
    if (kind === 'createWorld') worlds.add(name);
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
  function effect(expression: ESTree.Expression, name?: string) {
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
      output.overwrite(
        callee.start,
        callee.end,
        `${scope}.listen(${callee.object.name}, "${method}")`
      );
      listeners++;
    } else if (
      managed.has(callee.object.name) &&
      ['spawn', 'add', 'set', 'upsert'].includes(method)
    ) {
      const group = `${callee.object.name}.${method}`;
      const ordinal = setupCounts.get(group) ?? 0;
      if (!name) setupCounts.set(group, ordinal + 1);
      const key = name ?? `${group}#${ordinal}`;
      output.prependLeft(expression.start, `${scope}.once(${JSON.stringify(key)}, () => `);
      output.appendRight(expression.end, ')');
      if (name) managed.add(name);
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
          continue;
        }
        if (isExport) exported.push(id.name);
        wrap(id.name, init);
        effect(init, id.name);
      }
    } else if (node?.type === 'ExpressionStatement') effect(node.expression);
    else if (isExport && node) boundary = false;
  }
  if (!active && !managed.size && !listeners) return;
  output.prepend(
    `import { begin as ${scope}Begin } from "koota/vite/client";\nconst ${scope} = ${scope}Begin(import.meta.hot, import.meta.url);\n`
  );
  output.append(`\n${scope}.commit();\n`);
  // Leave mixed exports and existing boundaries to Vite and framework plugins.
  if (
    boundary &&
    exported.every((name) => managed.has(name)) &&
    !code.includes('import.meta.hot.accept')
  )
    output.append('if (import.meta.hot) import.meta.hot.accept();\n');
  return true;
}
