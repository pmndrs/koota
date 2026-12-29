import { analyze, type Variable } from 'eslint-scope';
import type { FunctionDeclaration, Node, Program } from 'estree';
import { walk } from 'estree-walker';
import type { ESTree, Rolldown } from 'vite';
import {
  definition,
  importedDefinitions,
  namedFunctions,
  warnUnfollowed,
  worldParameters,
} from './definitions.ts';
import type { Module, ReadSource, Run } from './types.ts';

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

  const ends: Module['ends'] = new Map();
  const start = program.body.find((node) => node.type !== 'ImportDeclaration')?.start ?? 0;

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
    worldParameters: await worldParameters(id),
    ends,
    readyAt: (names) => Math.max(start, ...[...names].map((name) => ends.get(name) ?? 0)),
    worlds: new WeakSet(),
    known,
    constant,
    handed,
    namedFunction,
  };
}

/**
 * Learns the definitions a const at the top of the module makes. Each is ready where the
 * statement ends, since a value lifted for it is made after the statement.
 */
export function learnDefinitions(
  { imports, functions, definitions, ends }: Module,
  node: ESTree.VariableDeclaration,
  end: number
) {
  for (const { id, init } of node.declarations) {
    if (!init || id.type !== 'Identifier') continue;
    const value = definition(init, imports, functions);
    if (!value) continue;
    definitions.set(id.name, value);
    ends.set(id.name, end);
  }
}
