import { analyze, type Variable } from 'eslint-scope';
import type { FunctionDeclaration, Node, Program } from 'estree';
import { walk } from 'estree-walker';
import type { ESTree, Rolldown } from 'vite';
import {
  definition,
  importedDefinitions,
  namedFunctions,
  warnUnfollowed,
  worldFunctions,
} from './definitions.ts';
import { leadsOf, wayBack } from './sources.ts';
import type { Module, ReadSource, Run } from './types.ts';
import { method } from './uses.ts';

/** The function a statement at the top declares, exported or not. */
export function declared(statement: Node) {
  const node =
    statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration'
      ? statement.declaration
      : statement;
  return node?.type === 'FunctionDeclaration' ? (node as FunctionDeclaration) : undefined;
}

/** Reads a module for what the compiler has to know before it changes anything. */
export async function readModule(
  context: Rolldown.PluginContext,
  id: string,
  program: ESTree.Program,
  /** The module as it was given to the plugin. */
  code: string,
  imports: Module['imports'],
  read: ReadSource
): Promise<Module> {
  // Vite parses JS after the TS transform. The scope analyzer uses the same nodes with ranges.
  const ast = program as unknown as Program;
  const scopes = analyze(ast, { ecmaVersion: 2025, sourceType: 'module' });
  const variables = new WeakMap<object, Variable>();
  for (const scope of scopes.scopes) {
    for (const variable of scope.variables) {
      for (const name of variable.identifiers) variables.set(name, variable);
      for (const ref of variable.references) variables.set(ref.identifier, variable);
    }
  }
  const { definitions, unfollowed } = await importedDefinitions(context, id, program, read);
  const moduleBinding = (node: object) => variables.get(node)?.scope.type === 'module';
  const parents = new WeakMap<Node, Node>();
  walk(ast, {
    enter(node, parent) {
      if (parent) parents.set(node, parent);
    },
  });
  /**
   * Function declarations exist before the module runs. Another module in an import cycle can call
   * one it imports, or one such a function calls, ahead of any value made at the top of this one.
   */
  const early = new Set<Node>();
  const topLevel = (node: Node) => {
    for (let parent = parents.get(node); parent && parent !== ast; parent = parents.get(node))
      node = parent;
    return node;
  };
  for (const statement of ast.body) {
    const fn = declared(statement);
    if (!fn) continue;
    if (statement !== fn) early.add(fn);
    for (const { identifier } of (fn.id && variables.get(fn.id)?.references) ?? []) {
      const user = topLevel(identifier as Node);
      const exported =
        user.type === 'ExportNamedDeclaration'
          ? !user.declaration
          : user.type === 'ExportDefaultDeclaration' && user.declaration === identifier;
      if (exported || (declared(user) ?? fn) !== fn) early.add(fn);
    }
  }
  const worldFunctionNames = await worldFunctions(id);
  // Whether a file this module imports could import it back. Direct eval is left as written, so
  // nothing asks there.
  const cycles =
    early.size > 0 &&
    !/\beval\b/.test(code) &&
    !!(await wayBack(await leadsOf(context, id, program), read));

  function known(node: ESTree.Node | Node) {
    if (node.type !== 'Identifier' && node.type !== 'MemberExpression') return;
    if (!moduleBinding(node.type === 'Identifier' ? node : node.object)) return;
    const kind = imports.name(node as ESTree.Expression);
    if (kind === 'Self' || kind === 'Index' || kind === 'Row' || kind === 'Archetype')
      return { kind };
    if (node.type !== 'Identifier') return;
    const lost = unfollowed.get(node.name);
    if (lost) warnUnfollowed(context, lost);
    return definitions.get(node.name);
  }

  // A call with arbitrary arguments can carry an entity, a user predicate or a tracking reader.
  function constant(node: ESTree.Argument): boolean {
    if (node.type === 'Identifier' || node.type === 'MemberExpression')
      return known(node) !== undefined;
    if (node.type !== 'CallExpression' || node.optional) return false;
    const { callee, arguments: args } = node;
    if (known(callee)?.kind === 'relation')
      return args.length === 1 && args[0].type === 'Literal' && args[0].value === '*';
    const factory = imports.name(callee);
    return (
      !!factory &&
      ['Not', 'Or', 'R', 'Read', 'Global'].includes(factory) &&
      moduleBinding(callee.type === 'MemberExpression' ? callee.object : callee) &&
      args.length > 0 &&
      args.every(constant)
    );
  }

  function handed(term: ESTree.Argument) {
    const info = known(term);
    if (info) return info.kind === 'machine' ? 0 : undefined;
    if (term.type !== 'CallExpression' || !constant(term)) return;
    if (known(term.callee)?.kind === 'relation') return 1;
    if (imports.name(term.callee) !== 'Global') return;
    let places = 0;
    for (const trait of term.arguments) {
      const held = known(trait);
      if (held?.kind !== 'trait' || held.tag === undefined) return;
      if (!held.tag) places++;
    }
    return places;
  }

  function namedFunction(node: ESTree.Argument) {
    if (node.type !== 'Identifier') return;
    const variable = variables.get(node);
    const [declaration] = variable?.defs ?? [];
    if (variable?.defs.length !== 1 || variable.references.some((ref) => ref.isWrite() && !ref.init))
      return;
    const value =
      declaration.type === 'FunctionName'
        ? declaration.node
        : declaration.type === 'Variable' && declaration.parent.kind === 'const'
          ? declaration.node.init
          : undefined;
    if (
      (value?.type !== 'FunctionDeclaration' &&
        value?.type !== 'ArrowFunctionExpression' &&
        value?.type !== 'FunctionExpression') ||
      value.async ||
      value.generator
    )
      return;
    return value as unknown as Run;
  }

  return {
    id,
    program,
    ast,
    imports,
    scopes,
    variables,
    parents,
    definitions,
    functions: namedFunctions(program),
    worldFunctions: worldFunctionNames,
    readyAt: new Map(),
    late: new Set(),
    start: program.body.find((node) => node.type !== 'ImportDeclaration')?.start ?? 0,
    worlds: new WeakSet(),
    known,
    constant,
    handed,
    namedFunction,
    runsEarly: (node) => cycles && early.has(declared(topLevel(node)) ?? node),
  };
}

/**
 * Whether a value is made without running code of the app. Koota's factories keep the functions
 * they are given for later, and a function written out runs when it is called.
 */
function inert(value: ESTree.Expression, imports: Module['imports']) {
  let quiet = true;
  walk(value as unknown as Node, {
    enter(node) {
      if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression')
        return this.skip();
      if (node.type === 'CallExpression') {
        const { callee } = node as unknown as ESTree.CallExpression;
        const stored =
          callee.type === 'MemberExpression' &&
          method(callee) === 'setStorage' &&
          callee.object.type === 'CallExpression';
        if (!imports.name(callee) && !stored) quiet = false;
      } else if (/^(New|TaggedTemplate|Import|Await|Yield|Class)Expression$/.test(node.type))
        quiet = false;
    },
  });
  return quiet;
}

/**
 * Learns the definitions a const at the top of the module makes. Each is ready where the
 * statement ends, since a value lifted for it is made after the statement and nothing in between
 * may use it. One whose statement goes on to run code is late.
 */
export function learnDefinitions(
  { imports, functions, definitions, readyAt, late }: Module,
  node: ESTree.VariableDeclaration,
  end: number
) {
  node.declarations.forEach(({ id, init }, index) => {
    if (!init || id.type !== 'Identifier') return;
    const value = definition(init, imports, functions);
    if (!value) return;
    definitions.set(id.name, value);
    if (node.declarations.slice(index + 1).every(({ init }) => !init || inert(init, imports)))
      readyAt.set(id.name, end);
    else late.add(id.name);
  });
}
