import type { Node } from 'estree';
import { walk } from 'estree-walker';
import type MagicString from 'magic-string';
import type { ESTree, Rolldown } from 'vite';
import { hoistCallback, keepTotals } from './callbacks.ts';
import { walkColumns, writeKernels } from './columns.ts';
import { createEmitter } from './emitter.ts';
import { changePair, convertForEach, readEntity, readOwnRecords } from './entities.ts';
import { compileLoops } from './loops.ts';
import { lookupOwners } from './lookups.ts';
import { declared, learnDefinitions, readModule } from './module.ts';
import { compileQuery, compileSelection } from './queries.ts';
import { noteCallbackReads, noteReads } from './reads.ts';
import { compileSpawn, compileSpawnLoop } from './spawns.ts';
import { queryByTarget } from './targets.ts';
import { leanElements } from './tuples.ts';
import type { Compilation, Host, Module, Optimizations, ReadSource, Run } from './types.ts';
import { method } from './uses.ts';
import { isQuery, recordTerms, viewOf, walkSlots } from './views.ts';

export { readSource } from './sources.ts';

/**
 * Compiles one module in place. A call is rewritten only where the code shows the result is the
 * same, and anything else stays as written. What it writes calls core through $compiler, and
 * through $loops for a loop, which can be in a module that needs nothing else of Koota.
 *
 * Each optimization is a file of its own, named as its option. This file only sets their order.
 * The module is read from the top, so a function uses the definitions made above it and the ones
 * it imports. Reads by entity, queries by target and lookups of owners need no world, so they
 * wait until every definition is known. Loops over arrays need nothing of Koota's. Kernels are
 * written last, from the code as every other rewrite left it.
 */
export async function compileModule(
  context: Rolldown.PluginContext,
  id: string,
  program: ESTree.Program,
  output: MagicString,
  /** What the names the compiler makes start with, which the module's own code does not hold. */
  prefix: string,
  imports: Module['imports'],
  on: Optimizations,
  read: ReadSource
) {
  const module = await readModule(context, id, program, output.original, imports, read);
  const emit = createEmitter(output, prefix);
  const c: Compilation = {
    module,
    emit,
    on,
    positional: new WeakSet(),
    inputs: new Map(),
    converted: new WeakMap(),
    projected: new WeakSet(),
    spawns: new WeakSet(),
    totals: new Map(),
    kernels: [],
  };

  const takesWorld = (run: Run, name: string) =>
    module.worldFunctions.has(name) && !run.async && !run.generator;
  for (const statement of program.body) {
    const declaration = declared(statement as unknown as Node) as unknown as
      ESTree.Function | undefined;
    // A function typed to take a World is read as a system is, with no system() around it.
    if (declaration?.id && takesWorld(declaration, declaration.id.name))
      compileFunction(c, declaration, true, statement.start, true);
    if (
      statement.type === 'ExportDefaultDeclaration' &&
      statement.declaration.type === 'CallExpression'
    )
      compileFactory(c, statement.declaration, statement.start);
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (node?.type !== 'VariableDeclaration' || node.kind !== 'const') continue;
    for (const { id, init } of node.declarations) {
      if (!init || id.type !== 'Identifier') continue;
      const run = init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression';
      if (run && takesWorld(init, id.name)) compileFunction(c, init, true, statement.start);
      else compileFactory(c, init, statement.start);
    }
    learnDefinitions(module, node, statement.end);
  }
  // What these call is made where its traits are ready. A use that can run before that is left
  // as written.
  if (!/\beval\b/.test(output.original)) {
    walk(module.ast, {
      enter(node) {
        if (on.spawns) compileSpawns(c, node);
        if (node.type !== 'CallExpression') return;
        if (on.entities) {
          readEntity(c, node as unknown as ESTree.CallExpression);
          changePair(c, node as unknown as ESTree.CallExpression);
        }
        if (on.targets) queryByTarget(c, node as unknown as ESTree.CallExpression);
        if (on.lookups) lookupOwners(c, node as unknown as ESTree.CallExpression);
      },
    });
  }
  if (on.loops) compileLoops(c);
  writeKernels(c);
  emit.finish();
}

function compileSpawns(c: Compilation, node: Node) {
  if (node.type === 'ForStatement') compileSpawnLoop(c, node as unknown as ESTree.ForStatement);
  else if (node.type === 'CallExpression') compileSpawn(c, node as unknown as ESTree.CallExpression);
}

/** Compiles the function a system or a set of actions is made from. */
function compileFactory(c: Compilation, value: ESTree.Expression, start: number) {
  if (value.type !== 'CallExpression') return;
  const factory = c.module.imports.name(value.callee);
  if (factory !== 'system' && factory !== 'createActions') return;
  const run = value.arguments[0];
  if (run?.type !== 'ArrowFunctionExpression' && run?.type !== 'FunctionExpression') return;
  compileFunction(c, run, factory === 'system', start);
}

/**
 * Compiles a function that is given a world: a system, a set of actions or a plain function.
 * Spawns come first. Queries and walks follow in a system, from the outside in, so a walk
 * settles what its query is given before the query is written. Totals come once the walks that
 * add to them are known.
 */
function compileFunction(c: Compilation, run: Run, isSystem: boolean, start: number, lazy = false) {
  const { module, emit, on } = c;
  const first = run.params[0];
  if (!run.body || first?.type !== 'Identifier') return;
  // The world the function is given, unless the code replaces it.
  const world = module.variables.get(first);
  if (!world || world.references.some((ref) => ref.isWrite())) return;
  // Direct eval cannot be proven safe by identifier resolution.
  if (/\beval\b/.test(emit.text(run))) return;
  module.worlds.add(world);
  const host: Host = { world, start, lazy, walks: new WeakSet() };
  walk(run.body as unknown as Node, {
    enter(node) {
      if (on.spawns) compileSpawns(c, node);
    },
  });
  // Neither can lexical receiver state, once a callback moves out of the system.
  if (!isSystem || /\b(this|super|arguments)\b|new\s*\.\s*target/.test(emit.text(run))) return;
  // Nested functions have their own lifetime. A query in one should stay there.
  walk(run.body as unknown as Node, {
    enter(node, parent) {
      if (
        node.type === 'ArrowFunctionExpression' ||
        node.type === 'FunctionExpression' ||
        node.type === 'FunctionDeclaration' ||
        node.type === 'ClassDeclaration' ||
        node.type === 'ClassExpression'
      )
        this.skip();
      if (node.type === 'CallExpression')
        compileCall(c, host, node as unknown as ESTree.CallExpression, parent);
    },
  });
  if (on.callbacks) keepTotals(c, host, run);
}

/** Compiles a call in a system: a query, a selection or a walk of a view. */
function compileCall(c: Compilation, host: Host, call: ESTree.CallExpression, parent: Node | null) {
  const { callee, arguments: args } = call;
  if (call.optional || callee.type !== 'MemberExpression' || !args.length) return;
  if (isQuery(c, host, call)) return compileQuery(c, host, call, parent);
  const operation = method(callee);
  if (
    operation !== 'select' &&
    operation !== 'each' &&
    operation !== 'forEach' &&
    operation !== 'map'
  )
    return;
  const source = viewOf(c, host, callee.object);
  if (!source) return;
  if (operation === 'select') return compileSelection(c, host, call, parent);
  compileWalk(c, host, call, operation, source, parent);
}

/**
 * Compiles a walk of a view. The order is the contract between the rewrites of a walk.
 *
 * Elements of tuples and reads by entity are rewritten first, in the callback's own text. The
 * terms the callback only reads are noted next, for the query to mark. A kernel is read after
 * that, since it takes over the reads by entity that were settled. A forEach becomes an each
 * where it can. The callback is hoisted last, which a kernel follows.
 */
function compileWalk(
  c: Compilation,
  host: Host,
  call: ESTree.CallExpression,
  operation: 'each' | 'forEach' | 'map',
  source: ESTree.CallExpression,
  parent: Node | null
) {
  const { module, on } = c;
  const { arguments: args } = call;
  const callee = call.callee as ESTree.MemberExpression;
  const callback = args[0];
  const direct = method(source.callee) === 'query';
  // The terms of a walk written out with its query or its selection are its own to mark.
  const owned = parent?.type === 'ExpressionStatement' && source === callee.object;
  // A callback given by name is read for what it does with its arguments and left alone.
  const named = args.length === 1 && operation === 'each' && owned && module.namedFunction(callback);
  if (named) noteCallbackReads(c, named, recordTerms(c, source.arguments), c.inputs);
  if (
    args.length !== 1 ||
    !(
      callback.type === 'ArrowFunctionExpression' ||
      (callback.type === 'FunctionExpression' && !callback.id && !callback.generator)
    ) ||
    callback.async
  )
    return;
  const scope = module.scopes.acquire(callback as unknown as Node);
  if (!scope) return;
  if (operation === 'each' || operation === 'forEach') host.walks.add(scope.block);
  // Only a walk of a query has its body changed. A selection is read for its inputs alone.
  const slots =
    operation === 'each' && (direct || owned)
      ? walkSlots(c, callback, recordTerms(c, source.arguments))
      : undefined;
  if (slots) {
    if (on.tuples) leanElements(c, callback, slots.records);
    if (direct && on.entities) readOwnRecords(c, callback, slots);
    if (owned) noteReads(c, callback, slots, c.inputs);
  }
  // A walk can also run as a loop over columns, off a view kept under a name as well.
  const kernel = on.columns && operation === 'each' ? walkColumns(c, host, call, source) : undefined;
  if (on.queries && on.entities && direct && owned && operation === 'forEach')
    convertForEach(c, call, callback, source);
  if (on.callbacks) hoistCallback(c, host, call, callback, scope, kernel);
}
