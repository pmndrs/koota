import { analyze, type Variable } from 'eslint-scope';
import type { FunctionDeclaration, Node, Program } from 'estree';
import { walk } from 'estree-walker';
import type MagicString from 'magic-string';
import type { ESTree, Rolldown } from 'vite';
import { optimizeAccumulator } from './accumulators.ts';
import {
  definition,
  importedDefinitions,
  namedFunctions,
  warnUnfollowed,
  worldFunctions,
} from './definitions.ts';
import { projectReads, readPosition, type Needs } from './projection.ts';
import type { kootaImports } from '../imports.ts';
import { readKernel, writeKernels, type Kernel } from './kernels.ts';
import { inspectGet } from './reads.ts';
import { onlyReadsList } from './lists.ts';
import { leadsOf, wayBack, type ReadSource } from './sources.ts';
import { literalFields } from './spawns.ts';

export { readSource } from './sources.ts';

type Run = ESTree.ArrowFunctionExpression | ESTree.Function;

function method(node: ESTree.Expression) {
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    !node.optional &&
    node.property.type === 'Identifier'
  )
    return node.property.name;
}

/** The optimizations of the plugin, each of which can be turned off. */
export type Optimizations = {
  /** Make a query written out with fixed terms once, and give each walk a walk of its own. */
  queries: boolean;
  /** Mark a trait a walk only reads as R, in a query that is made once. */
  reads: boolean;
  /** Make a walk's callback once, and keep a sum it adds to in a field. */
  callbacks: boolean;
  /** Read a record of an entity through the walk's cursor or a reader made for the trait or relation. */
  entities: boolean;
  /** Spawn a fixed list of traits through a function made for them. */
  spawns: boolean;
  /** Query the sources of a relation's target through a function made for the terms. */
  targets: boolean;
  /** Look up the owners of a key through a function made for the identifier. */
  lookups: boolean;
  /** Compile at and set with an index shown to be inside the tuple to the element itself. */
  tuples: boolean;
  /** Run a walk of whole columns as a loop over them. */
  columns: boolean;
};

/**
 * Compiles one module in place. A call is rewritten only where the code shows the result is the
 * same, and anything else stays as written. What it writes calls core through $compiler alone.
 *
 * The module is read from the top, so a system uses the definitions made above it and the ones
 * it imports. In a function, spawns come first. Queries and walks follow from the outside in,
 * so a walk settles what its query is given before the query is written. Reads by entity,
 * queries by target and lookups of owners wait until every definition is known. Kernels are
 * written last, from the code as every other rewrite left it.
 */
export async function optimizeSystems(
  context: Rolldown.PluginContext,
  id: string,
  program: ESTree.Program,
  output: MagicString,
  prefix: string,
  imports: ReturnType<typeof kootaImports>,
  on: Optimizations,
  read: ReadSource
) {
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
  const text = (node: ESTree.Node) => output.original.slice(node.start, node.end);
  const keys = new Map<string, string>();
  let sequence = 0;
  const helpers = new Set<string>();
  const convertedForEach = new WeakMap<ESTree.CallExpression, boolean>();
  /** The terms whose walks only read them, each with what that takes its fields for. */
  const inputs = new Map<ESTree.Argument, Needs>();
  const positional = new WeakSet<object>();
  const kernels: Kernel[] = [];
  /**
   * Moves each callback out of its walk. They run last, since a rewrite that writes over the end
   * of a callback would take what a move puts there with it.
   */
  const moves: (() => void)[] = [];
  /** The running totals kept in a field, which a kernel can keep in a local while it runs. */
  const totals = new Map<Variable, string>();
  const parents = new WeakMap<Node, Node>();
  walk(ast, {
    enter(node, parent) {
      if (parent) parents.set(node, parent);
    },
  });
  /** Reads that already come from a cursor. */
  const projected = new WeakSet<Node>();
  /** The worlds given to systems and actions. */
  const worlds = new WeakSet<Variable>();
  /** Where each trait of this module is ready. An imported one is from the first statement on. */
  const readyAt = new Map<string, number>();
  /** Traits whose statement goes on to run code, which could use a value made after the statement. */
  const late = new Set<string>();
  const start = program.body.find((node) => node.type !== 'ImportDeclaration')?.start ?? 0;
  /** Whether a file this module imports could import it back. */
  let cycles = false;
  /**
   * Function declarations exist before the module runs. Another module in an import cycle can call
   * one it imports, or one such a function calls, ahead of any value made at the top of this one.
   */
  const early = new Set<Node>();
  const declared = (statement: Node) => {
    const node =
      statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration'
        ? statement.declaration
        : statement;
    return node?.type === 'FunctionDeclaration' ? (node as FunctionDeclaration) : undefined;
  };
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
  /** Whether the code at a node can run before the values made at the top of the module exist. */
  const runsEarly = (node: Node) => cycles && early.has(declared(topLevel(node)) ?? node);

  function helper(name: 'createQuery' | 'Read' | 'Self' | 'Index' | '$compiler') {
    helpers.add(name);
    return prefix + name;
  }

  /**
   * A term as the query gets it, marked as an input when its walks only read it. Where that
   * rests on what a field holds, the trait says so once it is made, which is when this runs.
   */
  function input(term: ESTree.Argument) {
    const needs = on.reads ? inputs.get(term) : undefined;
    if (!needs) return text(term);
    const trait = text(term);
    const read = `${helper('Read')}(${trait})`;
    if (!needs.tuples.size && !needs.values.size) return read;
    const fields = [needs.tuples, needs.values].map((names) => JSON.stringify([...names]));
    const holds = `${helper('$compiler')}.readsCopies(${trait}, ${fields.join(', ')})`;
    return `(${holds} ? ${read} : ${trait})`;
  }

  function known(node: ESTree.Node | Node) {
    if (node.type !== 'Identifier' && node.type !== 'MemberExpression') return;
    if (!moduleBinding(node.type === 'Identifier' ? node : node.object)) return;
    const kind = imports.name(node as ESTree.Expression);
    if (kind === 'Self' || kind === 'Index' || kind === 'Row') return { kind };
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

  /**
   * How many arguments each gets for a term that hands no record of the row. A machine only
   * filters. Every target a relation finds is one argument, and a Global is one for each trait
   * of the world that holds data.
   */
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

  /** The function a name stands for, when the name is given one function and never another value. */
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
    return value as unknown as ESTree.ArrowFunctionExpression | ESTree.Function;
  }

  const analysis = { known, handed, variables, parents, projected };

  /**
   * Makes a value once, ahead of the statement at start, and returns its name. A function
   * declaration can be called before the statements ahead of it have run, so what it lifts is
   * lazy: made by its first use and not ahead of it.
   */
  function liftTo(start: number, value: string, site?: number, lazy = false) {
    // A value made for one place in the code is shared with no other place.
    const key = `${lazy ? start : ''} ${site ?? ''} ${value}`;
    let name = keys.get(key);
    if (!name) {
      name = prefix + sequence++;
      if (lazy) {
        output.appendLeft(start, `\nvar ${name};\n`);
        name = `(${name} ??= ${value})`;
      } else output.appendLeft(start, `\nconst ${name} = ${value};\n`);
      keys.set(key, name);
    }
    return name;
  }

  /**
   * Spawns a fixed list of traits through a function made for that list, which takes the values
   * by position. The values stay where they are, so they run in the same order and can hold
   * code that is optimized in turn.
   */
  function spawn(call: ESTree.CallExpression, world: Variable, start: number, lazy: boolean) {
    const { callee, arguments: args } = call;
    if (
      call.optional ||
      !args.length ||
      callee.type !== 'MemberExpression' ||
      method(callee) !== 'spawn' ||
      variables.get(callee.object) !== world
    )
      return;
    const traits = new Set<string>();
    const terms: string[] = [];
    const values: ESTree.Expression[] = [];
    for (const arg of args) {
      const config = arg.type === 'CallExpression' && !arg.optional ? arg : undefined;
      const trait = config ? config.callee : arg;
      if (trait.type !== 'Identifier' || traits.has(trait.name)) return;
      traits.add(trait.name);
      const kind = known(trait)?.kind;
      // A pair is made where it is written and passed on as the value.
      if (config && (kind === 'relation' || kind === 'identifier')) {
        values.push(config);
        terms.push(`[${trait.name}]`);
        continue;
      }
      if (kind !== 'trait' && (kind !== 'machine' || config)) return;
      const value = config?.arguments[0];
      if (!value) {
        terms.push(trait.name);
        continue;
      }
      if (config.arguments.length > 1 || value.type === 'SpreadElement') return;
      const fields = literalFields(value);
      values.push(...(fields?.values() ?? [value]));
      const names = [...(fields?.keys() ?? [])].map((name) => JSON.stringify(name));
      terms.push(`[${[trait.name, ...names].join(', ')}]`);
    }
    const key = `${helper('$compiler')}.createSpawner(${terms.join(', ')})`;
    let from = call.start;
    let code = `${liftTo(start, key, undefined, lazy)}(${text(callee.object)}`;
    for (const value of values) {
      positional.add(value);
      // The range of a value leaves out its parentheses, which only a sequence needs here.
      const sequence = value.type === 'SequenceExpression';
      output.overwrite(from, value.start, `${code}, ${sequence ? '(' : ''}`);
      from = value.end;
      code = sequence ? ')' : '';
    }
    output.overwrite(from, call.end, code + ')');
  }

  /** The world a system or a set of actions is given, unless the code replaces it. */
  function worldOf(run: Run) {
    const first = run.params[0];
    if (!run.body || first?.type !== 'Identifier') return;
    const world = variables.get(first);
    if (world && !world.references.some((ref) => ref.isWrite())) return world;
  }

  function system(run: Run, world: Variable, start: number, lazy: boolean) {
    if (!run.body) return;
    const lift = (value: string, site?: number) => liftTo(start, value, site, lazy);
    const walks = new WeakSet<Node>();

    const query = (node: ESTree.CallExpression) => {
      const { callee } = node;
      return (
        !node.optional &&
        callee.type === 'MemberExpression' &&
        variables.get(callee.object) === world &&
        (method(callee) === 'query' || method(callee) === 'queryFirst')
      );
    };

    /**
     * The call that makes a view: a query of the world or a selection of a view, kept in a const
     * or not.
     */
    function view(node: ESTree.Expression): ESTree.CallExpression | undefined {
      if (node.type === 'Identifier') {
        const declaration = variables.get(node)?.defs[0];
        if (
          declaration?.type !== 'Variable' ||
          declaration.parent.kind !== 'const' ||
          declaration.node.id.type !== 'Identifier' ||
          declaration.node.init?.type !== 'CallExpression'
        )
          return;
        const value = declaration.node.init as unknown as ESTree.CallExpression;
        // A name has no value until its declaration is over, so the search only goes back.
        if (value.end > node.start) return;
        node = value;
      }
      if (node.type !== 'CallExpression' || node.optional) return;
      if (query(node) && method(node.callee) === 'query') return node;
      if (
        node.callee.type === 'MemberExpression' &&
        method(node.callee) === 'select' &&
        view(node.callee.object as ESTree.Expression)
      )
        return node;
    }

    function projection(terms: ESTree.Argument[]) {
      const result: ESTree.Argument[] = [];
      for (const term of terms) {
        if (term.type === 'CallExpression' && constant(term)) {
          const kind = imports.name(term.callee);
          if (kind === 'Not') continue;
          if (kind === 'R' || kind === 'Read') {
            result.push(...term.arguments);
            continue;
          }
        }
        result.push(term);
      }
      return result;
    }

    /** Whether a view leaves rows of its tables out, by a tag, a state or a term it must lack. */
    function filters(call: ESTree.CallExpression): boolean {
      if (method(call.callee) === 'select')
        return filters(view((call.callee as ESTree.MemberExpression).object as ESTree.Expression)!);
      return call.arguments.some((term) => {
        const info = known(term);
        if (info) return !!info.tag || info.kind === 'machine';
        return term.type === 'CallExpression' && imports.name(term.callee) === 'Not';
      });
    }

    /**
     * A view kept under a name serves every walk of it. A term is an input when each walk only
     * reads the term and nothing else is done with the name but to read the size of the view or
     * its first entity, which hands out no record.
     */
    function keptReads(call: ESTree.CallExpression, declarator: Node | null) {
      const variable = declarator?.type === 'VariableDeclarator' && variables.get(declarator.id);
      if (!variable) return;
      const terms = projection(call.arguments);
      let read: Map<ESTree.Argument, Needs> | undefined;
      for (const ref of variable.references) {
        if (ref.init) continue;
        const member = parents.get(ref.identifier as Node) as ESTree.Node | undefined;
        if (
          ref.isWrite() ||
          member?.type !== 'MemberExpression' ||
          (member.object as object) !== ref.identifier
        )
          return;
        const name = method(member);
        if ((name === 'length' || name === 'first') && readPosition(member as Node, parents))
          continue;
        const walked = parents.get(member as Node) as ESTree.Node | undefined;
        if (
          name !== 'each' ||
          walked?.type !== 'CallExpression' ||
          walked.callee !== member ||
          walked.arguments.length !== 1 ||
          parents.get(walked as unknown as Node)?.type !== 'ExpressionStatement'
        )
          return;
        const [callback] = walked.arguments;
        const fn =
          callback.type === 'ArrowFunctionExpression' || callback.type === 'FunctionExpression'
            ? callback
            : namedFunction(callback);
        if (!fn) return;
        const found = new Map<ESTree.Argument, Needs>();
        projectReads(output, fn, terms, analysis, { inputs: found, shared: true });
        // A term stays when this walk reads it too, with what every walk takes its fields for.
        for (const [term, needs] of read ?? []) {
          const more = found.get(term);
          if (!more) read!.delete(term);
          else
            for (const kind of ['tuples', 'values'] as const)
              for (const name of more[kind]) needs[kind].add(name);
        }
        read ??= found;
      }
      for (const [term, needs] of read ?? []) inputs.set(term, needs);
    }

    /**
     * Whether a view is only used by the member read off it, so nothing can tell which view it was.
     * A walk returns its view, which has to go nowhere.
     */
    function staysInPlace(call: ESTree.CallExpression, member: Node | null) {
      if (member?.type !== 'MemberExpression' || (member.object as unknown) !== call) return false;
      const name = method(member as unknown as ESTree.Expression);
      if (name !== 'each') return ['get', 'tables', 'length', 'first'].includes(name!);
      const walk = parents.get(member);
      return walk?.type === 'CallExpression' && parents.get(walk)?.type === 'ExpressionStatement';
    }

    function visit(call: ESTree.CallExpression, parent: Node | null) {
      const { callee, arguments: args } = call;
      if (call.optional || callee.type !== 'MemberExpression' || !args.length) return;
      if (query(call)) {
        if (!on.queries || !args.every(constant)) return;
        if (method(callee) === 'query') keptReads(call, parent);
        const terms = args.map(input).join(', ');
        const indexed = convertedForEach.get(call);
        const parameters =
          indexed === undefined
            ? terms
            : `${helper('Read')}(${terms}), ${helper('Self')}${indexed ? ', ' + helper('Index') : ''}`;
        // A query walked where it is written gets a query of its own, and so a walk of its own.
        // Two walks of the same terms would share one otherwise, and V8 inlines a callback into
        // a walk only while the walk has seen no other.
        const walked =
          parent?.type === 'MemberExpression' &&
          (parent.object as unknown) === call &&
          !parent.computed &&
          !parent.optional &&
          parent.property.type === 'Identifier' &&
          parent.property.name === 'each' &&
          parents.get(parent)?.type === 'CallExpression';
        const key = walked
          ? lift(`${helper('$compiler')}.createOwnQuery(${parameters})`, call.start)
          : lift(`${helper('createQuery')}(${parameters})`);
        output.overwrite(call.start, call.end, `${text(callee)}(${key})`);
        return;
      }
      const operation = method(callee);
      if (
        operation !== 'select' &&
        operation !== 'each' &&
        operation !== 'forEach' &&
        operation !== 'map'
      )
        return;
      const source = view(callee.object);
      if (!source) return;
      if (operation === 'select') {
        if (!on.queries) return;
        if (args.every(constant)) {
          keptReads(call, parent);
          // A selection used where it is written gets a list of its own. It is found by that list
          // instead of by what the list holds, and its lookup and walk are seen by no other place.
          const from = callee.object.end;
          if (
            staysInPlace(call, parent) &&
            /^\s*\.\s*select\s*\(/.test(output.original.slice(from, args[0].start))
          ) {
            const compiler = helper('$compiler');
            const terms = args.map(input).join(', ');
            const list = lift(`${compiler}.createOwnParameters(${terms})`, call.start);
            output.appendLeft(call.start, `${compiler}.selectOwn(`);
            output.overwrite(from, call.end, `, ${list})`);
            return;
          }
        }
        for (const term of args) {
          if (on.reads && inputs.has(term)) output.overwrite(term.start, term.end, lift(input(term)));
          else if (term.type === 'CallExpression' && constant(term))
            output.overwrite(term.start, term.end, lift(text(term)));
        }
        return;
      }
      const callback = args[0];
      const direct = method(source.callee) === 'query';
      // The terms of a walk written out with its query or its selection are its own to mark.
      const owned = parent?.type === 'ExpressionStatement' && source === callee.object;
      // A callback given by name is read for what it does with its arguments and left alone.
      const named = args.length === 1 && operation === 'each' && owned && namedFunction(callback);
      if (named)
        projectReads(output, named, projection(source.arguments), analysis, {
          inputs,
          shared: true,
        });
      if (
        args.length !== 1 ||
        !(
          callback.type === 'ArrowFunctionExpression' ||
          (callback.type === 'FunctionExpression' && !callback.id && !callback.generator)
        ) ||
        callback.async
      )
        return;
      const scope = scopes.acquire(callback as unknown as Node);
      if (!scope) return;
      if (operation === 'each' || operation === 'forEach') walks.add(scope.block);
      // Only a walk of a query has its body changed. A selection is read for its inputs alone.
      if (operation === 'each' && (direct || owned))
        projectReads(output, callback, projection(source.arguments), analysis, {
          inputs: owned ? inputs : undefined,
          shared: !direct || !on.entities,
          elements: on.tuples,
        });
      // A walk can also run as a loop over columns, off a view kept under a name as well. This
      // comes after the reads by entity are settled, which a kernel takes over.
      const kernel =
        on.columns &&
        operation === 'each' &&
        /^\s*\.\s*each\s*\(\s*$/.test(output.original.slice(callee.object.end, callback.start))
          ? readKernel(
              callback,
              projection(source.arguments),
              known,
              (term) =>
                term.type === 'CallExpression' && imports.name(term.callee) === 'Global'
                  ? handed(term)
                  : undefined,
              filters(source),
              { parents, variables, prefix, projected }
            )
          : undefined;
      if (kernel) {
        kernel.length = (term, field) =>
          lift(`${helper('$compiler')}.columnLength(${text(term)}, ${JSON.stringify(field)})`);
        output.appendLeft(
          call.start,
          `${helper('$compiler')}.each${kernel.marked ? 'Marked' : 'Columns'}(`
        );
        output.overwrite(callee.object.end, callback.start, ', ');
        if (kernel.tests.size) {
          const traits = [...kernel.tests.values()].map(({ trait }) => text(trait));
          output.overwrite(callback.end, call.end, `, ${lift(`[${traits.join(', ')}]`)})`);
        }
        kernels.push(kernel);
      }
      if (
        on.queries &&
        on.entities &&
        direct &&
        owned &&
        operation === 'forEach' &&
        callback.type === 'ArrowFunctionExpression' &&
        callback.params.length <= 2 &&
        callback.params.every((param) => param.type === 'Identifier') &&
        projectReads(output, callback, source.arguments, analysis, { prefix: prefix + 'Row' })
      ) {
        convertedForEach.set(source, callback.params.length === 2);
        output.overwrite(callee.property.start, callee.property.end, 'each');
      }
      // Keep closure state local to the call. In particular, never share scratch storage
      // between a nested walk and the callback it interrupted.
      if (
        scope.through.some(
          (ref) =>
            ref.identifier.name === 'arguments' ||
            (ref.resolved && ref.resolved.scope.type !== 'module')
        )
      )
        return;
      if (!on.callbacks) return;
      if (kernel) kernel.lift = (value) => lift(value, call.start);
      const name = prefix + sequence++;
      if (lazy) {
        // The callback stays where it is and is made by the first call.
        output.appendLeft(start, `\nvar ${name};\n`);
        output.appendLeft(callback.start, `(${name} ??= `);
        output.appendRight(callback.end, ')');
        return;
      }
      moves.push(() => {
        output.appendLeft(callback.start, name);
        output.prependRight(callback.start, `const ${name} = `);
        output.appendLeft(callback.end, ';\n');
        output.move(callback.start, callback.end, start);
      });
    }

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
        if (node.type === 'CallExpression') visit(node as unknown as ESTree.CallExpression, parent);
      },
    });
    if (on.callbacks && run.body.type === 'BlockStatement') {
      for (const statement of run.body.body) {
        if (statement.type !== 'VariableDeclaration' || statement.kind !== 'let') continue;
        const variable = variables.get(statement.declarations[0].id);
        if (
          variable &&
          optimizeAccumulator(output, variable, parents, walks, positional, prefix + 'Sum')
        )
          totals.set(variable, prefix + 'Sum');
      }
    }
  }

  /**
   * A relation and its one target, where the target is a name or a field. Such a target runs no
   * code of its own, so a function can be handed it ahead of what the pair is for.
   */
  function pairOf(node: ESTree.Argument) {
    if (
      node.type !== 'CallExpression' ||
      node.optional ||
      node.callee.type !== 'Identifier' ||
      known(node.callee)?.kind !== 'relation' ||
      node.arguments.length !== 1
    )
      return;
    const [target] = node.arguments;
    if (reference(target)) return { relation: node.callee, target };
  }

  function reference(node: ESTree.Node): boolean {
    if (node.type === 'MemberExpression')
      return !node.computed && !node.optional && reference(node.object);
    return node.type === 'Identifier' || node.type === 'ThisExpression';
  }

  /**
   * Reads a record of any entity through a function made for the trait or the relation and for what
   * the code uses of the record. The receiver can be anything with a get, which that function finds
   * out when it runs.
   */
  function readEntity(call: ESTree.CallExpression) {
    const { callee, arguments: args } = call;
    if (
      projected.has(call as unknown as Node) ||
      call.optional ||
      args.length !== 1 ||
      callee.type !== 'MemberExpression' ||
      callee.computed ||
      callee.property.type !== 'Identifier' ||
      callee.property.name !== 'get' ||
      callee.object.type === 'Super' ||
      isWorld(callee.object) ||
      // A chain that starts in the receiver decides whether get is called at all.
      (callee.object as { type: string }).type === 'ChainExpression' ||
      chained(callee.object)
    )
      return;
    const pair = pairOf(args[0]);
    const trait = text(pair?.relation ?? args[0]);
    const info = pair ? known(pair.relation)?.store : known(args[0]);
    if (info?.kind !== 'trait' || info.tag || late.has(trait)) return;
    // A ?. that skips the call skips the target too, and reading a field of nothing would throw.
    if (pair && callee.optional && pair.target.type === 'MemberExpression') return;
    if (runsEarly(call as unknown as Node)) return;
    const use = inspectGet(call as unknown as Node, info, parents, variables);
    const node = use?.node as unknown as ESTree.Node | undefined;
    // A parenthesized part starts later than the read around it.
    if (!use || !node || node.start !== call.start || callee.object.start !== call.start) return;
    const pick = [use.pick, use.element].flatMap((part) =>
      part === undefined ? [] : [', ' + JSON.stringify(part)]
    );
    // The reader falls back to the code as it is written here. Its parameters carry the prefix,
    // so they hide no trait or relation of the module.
    const [entity, target] = [`${prefix}Entity`, `${prefix}Target`];
    const [before, after] = pair
      ? [
          output.original.slice(callee.object.end, pair.target.start),
          output.original.slice(pair.target.end, node.end),
        ]
      : [output.original.slice(callee.object.end, node.end), ''];
    const written = pair
      ? `(${entity}, ${target}) => ${entity}${before}${target}${after}`
      : `(${entity}) => ${entity}${before}`;
    const reader = liftTo(
      readyAt.get(trait) ?? start,
      `${helper('$compiler')}.${pair ? 'createPairReader' : 'createEntityReader'}(${trait}, ${written}, ${use.optional}${pick.join('')})`
    );
    output.appendLeft(call.start, reader + '(');
    if (pair) {
      output.overwrite(callee.object.end, pair.target.start, ', ');
      output.overwrite(pair.target.end, node.end, ')');
    } else output.overwrite(callee.object.end, node.end, ')');
  }

  /**
   * Runs a query that names one target known as the code runs through a function made for its
   * terms, which takes the world and the target. The target stays where it is and can hold code
   * that is optimized in turn.
   */
  function queryByTarget(call: ESTree.CallExpression) {
    const { callee, arguments: args } = call;
    if (call.optional || callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier')
      return;
    const name = method(callee);
    if (name !== 'query' && name !== 'queryFirst') return;
    const dynamic = args.filter((term) => !constant(term));
    const [pair] = dynamic;
    if (
      dynamic.length !== 1 ||
      pair.type !== 'CallExpression' ||
      pair.optional ||
      pair.callee.type !== 'Identifier' ||
      known(pair.callee)?.kind !== 'relation' ||
      pair.arguments.length !== 1
    )
      return;
    const [target] = pair.arguments;
    if (/^(SpreadElement|SequenceExpression|Literal)$/.test(target.type)) return;
    const relation = pair.callee.name;
    if (runsEarly(call as unknown as Node)) return;
    // The parameter carries the prefix, so it hides no trait or relation of the module.
    const held = `${prefix}Target`;
    const terms = args.map((term) => (term === pair ? `${relation}(${held})` : text(term)));
    // It is made where the last thing it names is ready.
    let ready = readyAt.get(relation) ?? start;
    let waits = late.has(relation);
    for (const term of args) {
      if (term === pair) continue;
      walk(term as unknown as Node, {
        enter(node) {
          if (node.type !== 'Identifier') return;
          ready = Math.max(ready, readyAt.get(node.name) ?? 0);
          waits ||= late.has(node.name);
        },
      });
    }
    if (waits) return;
    const site = liftTo(
      ready,
      `${helper('$compiler')}.createTargetQuery((${held}) => [${terms.join(', ')}], ${name === 'queryFirst'}${args.length === 1 ? `, ${relation}` : ''})`
    );
    output.overwrite(call.start, target.start, `${site}(${callee.object.name}, `);
    output.overwrite(target.end, call.end, ')');
  }

  /**
   * Looks up the owners of a key through a function made for the identifier, which takes the
   * world and the key and can hand out one list for many lookups. That holds only where the code
   * reads the list and does nothing else with it.
   */
  function lookupOwners(call: ESTree.CallExpression) {
    const { callee, arguments: args } = call;
    if (call.optional || callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier')
      return;
    const [pair] = args;
    if (
      method(callee) !== 'lookupAll' ||
      args.length !== 1 ||
      pair.type !== 'CallExpression' ||
      pair.optional ||
      pair.callee.type !== 'Identifier' ||
      known(pair.callee)?.kind !== 'identifier' ||
      pair.arguments.length !== 1
    )
      return;
    const [key] = pair.arguments;
    const identifier = pair.callee.name;
    if (/^(SpreadElement|SequenceExpression)$/.test(key.type) || late.has(identifier)) return;
    const node = call as unknown as Node;
    if (runsEarly(node) || !onlyReadsList(node, parents, variables)) return;
    const reader = liftTo(
      readyAt.get(identifier) ?? start,
      `${helper('$compiler')}.createOwnersReader(${identifier})`
    );
    output.overwrite(call.start, key.start, `${reader}(${callee.object.name}, `);
    output.overwrite(key.end, call.end, ')');
  }

  /** Reads of a world have a way of their own, so a reader would only be in between. */
  function isWorld(node: ESTree.Expression) {
    const variable = variables.get(node);
    return !!variable && (worlds.has(variable) || variable.name === 'world');
  }

  function chained(node: ESTree.Node): boolean {
    if (node.type === 'MemberExpression') return node.optional || chained(node.object);
    return node.type === 'CallExpression' && (node.optional || chained(node.callee));
  }

  function candidate(value: ESTree.Expression, start: number) {
    if (value.type !== 'CallExpression') return;
    const factory = imports.name(value.callee);
    if (factory !== 'system' && factory !== 'createActions') return;
    const run = value.arguments[0];
    if (run?.type !== 'ArrowFunctionExpression' && run?.type !== 'FunctionExpression') return;
    optimize(run, factory === 'system', start);
  }

  /** Optimizes a function that is given a world: a system, a set of actions or a plain function. */
  function optimize(run: Run, isSystem: boolean, start: number, lazy = false) {
    const world = worldOf(run);
    // Direct eval cannot be proven safe by identifier resolution.
    if (!world || /\beval\b/.test(text(run))) return;
    worlds.add(world);
    // Spawns come first, since the edits below attach to the text around the values.
    walk(run.body as unknown as Node, {
      enter(node) {
        if (on.spawns && node.type === 'CallExpression')
          spawn(node as unknown as ESTree.CallExpression, world, start, lazy);
      },
    });
    // Neither can lexical receiver state, once a callback moves out of the system.
    if (isSystem && !/\b(this|super|arguments)\b|new\s*\.\s*target/.test(text(run)))
      system(run, world, start, lazy);
  }

  /**
   * Whether a value is made without running code of the app. Koota's factories keep the functions
   * they are given for later, and a function written out runs when it is called.
   */
  function inert(value: ESTree.Expression) {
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

  const functions = namedFunctions(program);
  // A function typed to take a World is read as a system is, with no system() around it.
  const plain = await worldFunctions(id);
  const takesWorld = (run: Run | FunctionDeclaration, name: string) =>
    plain.has(name) && !run.async && !run.generator;
  for (const statement of program.body) {
    const declaration = declared(statement as unknown as Node);
    if (declaration?.id && takesWorld(declaration, declaration.id.name)) {
      optimize(declaration as unknown as Run, true, statement.start, true);
    }
    if (
      statement.type === 'ExportDefaultDeclaration' &&
      statement.declaration.type === 'CallExpression'
    )
      candidate(statement.declaration, statement.start);
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (node?.type !== 'VariableDeclaration' || node.kind !== 'const') continue;
    for (const { id, init } of node.declarations) {
      if (!init || id.type !== 'Identifier') continue;
      const run = init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression';
      if (run && takesWorld(init, id.name)) optimize(init, true, statement.start);
      else candidate(init, statement.start);
    }
    node.declarations.forEach(({ id, init }, index) => {
      if (!init || id.type !== 'Identifier') return;
      const value = definition(init, imports, functions);
      if (!value) return;
      definitions.set(id.name, value);
      // A value lifted for the trait is made after the statement, so nothing in between may use it.
      if (node.declarations.slice(index + 1).every(({ init }) => !init || inert(init)))
        readyAt.set(id.name, statement.end);
      else late.add(id.name);
    });
  }
  // Neither of these has to know the world, so every function in the module can use them. What
  // they call is made where its traits are ready. A use that can run before that is left as written.
  if (!/\beval\b/.test(output.original)) {
    cycles = early.size > 0 && !!(await wayBack(await leadsOf(context, id, program), read));
    walk(ast, {
      enter(node) {
        if (node.type !== 'CallExpression') return;
        if (on.entities) readEntity(node as unknown as ESTree.CallExpression);
        if (on.targets) queryByTarget(node as unknown as ESTree.CallExpression);
        if (on.lookups) lookupOwners(node as unknown as ESTree.CallExpression);
      },
    });
  }
  writeKernels(output, kernels, prefix, totals, parents);
  for (const move of moves) move();
  if (helpers.size) {
    const names = [...helpers].map((name) => `${name} as ${prefix}${name}`);
    output.prepend(`import { ${names.join(', ')} } from "koota";\n`);
  }
}
