import { analyze, type Variable } from 'eslint-scope';
import type { Node, Program } from 'estree';
import { walk } from 'estree-walker';
import type MagicString from 'magic-string';
import type { ESTree, Rolldown } from 'vite';
import { optimizeAccumulator } from './accumulators.ts';
import { definition, importedDefinitions } from './definitions.ts';
import { projectReads, readPosition } from './projection.ts';
import type { kootaImports } from './imports.ts';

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

export async function optimizeSystems(
  context: Rolldown.PluginContext,
  id: string,
  program: ESTree.Program,
  output: MagicString,
  prefix: string,
  imports: ReturnType<typeof kootaImports>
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
  const definitions = await importedDefinitions(context, id, program);
  const moduleBinding = (node: object) => variables.get(node)?.scope.type === 'module';
  const text = (node: ESTree.Node) => output.original.slice(node.start, node.end);
  const keys = new Map<string, string>();
  let sequence = 0;
  const helpers = new Set<string>();
  const convertedForEach = new WeakMap<ESTree.CallExpression, boolean>();
  const inputs = new WeakSet<ESTree.Argument>();

  function helper(name: 'createQuery' | 'Read' | 'Self' | 'Index' | '$internal') {
    helpers.add(name);
    return prefix + name;
  }

  function known(node: ESTree.Node | Node) {
    if (node.type !== 'Identifier' && node.type !== 'MemberExpression') return;
    if (!moduleBinding(node.type === 'Identifier' ? node : node.object)) return;
    const kind = imports.name(node as ESTree.Expression);
    if (kind === 'Self' || kind === 'Index' || kind === 'Row') return { kind };
    if (node.type === 'Identifier') return definitions.get(node.name);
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

  function system(run: Run, start: number) {
    const first = run.params[0];
    if (!run.body || first?.type !== 'Identifier') return;
    const world = variables.get(first);
    if (!world || world.references.some((ref) => ref.isWrite())) return;
    const parents = new WeakMap<Node, Node>();
    const walks = new WeakSet<Node>();
    const projected = new WeakSet<Node>();
    walk(run.body as unknown as Node, {
      enter(node, parent) {
        parents.set(node, parent ?? (run as unknown as Node));
      },
    });

    const query = (node: ESTree.CallExpression) => {
      const { callee } = node;
      return (
        !node.optional &&
        callee.type === 'MemberExpression' &&
        variables.get(callee.object) === world &&
        (method(callee) === 'query' || method(callee) === 'queryFirst')
      );
    };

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
        node = declaration.node.init as unknown as ESTree.CallExpression;
      }
      if (node.type !== 'CallExpression' || node.optional) return;
      if (query(node) && method(node.callee) === 'query') return node;
      if (
        node.callee.type === 'MemberExpression' &&
        method(node.callee) === 'select' &&
        node.callee.object.type === 'CallExpression' &&
        query(node.callee.object) &&
        method(node.callee.object.callee) === 'query'
      )
        return node;
    }

    function lift(value: string) {
      let name = keys.get(value);
      if (!name) {
        name = prefix + sequence++;
        output.appendLeft(start, `const ${name} = ${value};\n`);
        keys.set(value, name);
      }
      return name;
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

    function visit(call: ESTree.CallExpression, parent: Node | null) {
      const { callee, arguments: args } = call;
      if (call.optional || callee.type !== 'MemberExpression' || !args.length) return;
      if (query(call)) {
        if (!args.every(constant)) return;
        const terms = args
          .map((term) => (inputs.has(term) ? `${helper('Read')}(${text(term)})` : text(term)))
          .join(', ');
        const indexed = convertedForEach.get(call);
        const parameters =
          indexed === undefined
            ? terms
            : `${helper('Read')}(${terms}), ${helper('Self')}${indexed ? ', ' + helper('Index') : ''}`;
        const key = lift(`${helper('createQuery')}(${parameters})`);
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
        for (const term of args) {
          if (term.type === 'CallExpression' && constant(term))
            output.overwrite(term.start, term.end, lift(text(term)));
        }
        return;
      }
      const callback = args[0];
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
      if (method(source.callee) === 'query') {
        const analysis = { known, variables, parents, projected };
        const standalone = parent?.type === 'ExpressionStatement' && source === callee.object;
        if (operation === 'each')
          projectReads(output, callback, projection(source.arguments), analysis, {
            inputs: standalone ? inputs : undefined,
            closed: scope.through.length === 0,
          });
        if (
          operation === 'forEach' &&
          callback.type === 'ArrowFunctionExpression' &&
          standalone &&
          callback.params.length <= 2 &&
          callback.params.every((param) => param.type === 'Identifier') &&
          projectReads(output, callback, source.arguments, analysis, { prefix: prefix + 'Row' })
        ) {
          convertedForEach.set(source, callback.params.length === 2);
          output.overwrite(callee.property.start, callee.property.end, 'each');
        }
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
      const name = prefix + sequence++;
      output.appendLeft(callback.start, name);
      output.prependRight(callback.start, `const ${name} = `);
      output.appendLeft(callback.end, ';\n');
      output.move(callback.start, callback.end, start);
    }

    /**
     * Reads one scalar field of any entity without making its record. The receiver can be anything
     * with a get, which the reader finds out when it runs.
     */
    function readField(call: ESTree.CallExpression) {
      const node = call as unknown as Node;
      const { callee, arguments: args } = call;
      if (
        projected.has(node) ||
        call.optional ||
        args.length !== 1 ||
        callee.type !== 'MemberExpression' ||
        method(callee) !== 'get' ||
        callee.object.type === 'Super' ||
        // World traits have a read of their own.
        variables.get(callee.object) === world ||
        // A parenthesized receiver starts later than the call.
        callee.object.start !== call.start
      )
        return;
      const member = parents.get(node);
      if (
        member?.type !== 'MemberExpression' ||
        member.object !== node ||
        member.computed ||
        member.property.type !== 'Identifier' ||
        // A chain that starts in the receiver decides whether get is called at all.
        (callee.object as { type: string }).type === 'ChainExpression' ||
        chained(callee.object)
      )
        return;
      const field = member.property.name;
      if (!known(args[0])?.fields?.has(field)) return;
      const wrapper = parents.get(member);
      const read = wrapper?.type === 'ChainExpression' ? wrapper : member;
      if (!readPosition(read, parents) || (member as unknown as ESTree.Node).start !== call.start)
        return;
      const trait = text(args[0]);
      const reader = lift(
        `${trait}[${helper('$internal')}].createFieldReader(${trait}, ${JSON.stringify(field)}, ${!!member.optional})`
      );
      output.appendLeft(call.start, reader + '(');
      output.overwrite(callee.object.end, (member as unknown as ESTree.Node).end, ')');
    }

    function chained(node: ESTree.Node): boolean {
      if (node.type === 'MemberExpression') return node.optional || chained(node.object);
      return node.type === 'CallExpression' && (node.optional || chained(node.callee));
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
    // A field reader belongs to no call, so reads in nested functions use one too.
    walk(run.body as unknown as Node, {
      enter(node) {
        if (node.type === 'CallExpression') readField(node as unknown as ESTree.CallExpression);
      },
    });
    if (run.body.type === 'BlockStatement') {
      for (const statement of run.body.body) {
        if (statement.type !== 'VariableDeclaration' || statement.kind !== 'let') continue;
        const variable = variables.get(statement.declarations[0].id);
        if (variable) optimizeAccumulator(output, variable, parents, walks, prefix + 'Sum');
      }
    }
  }

  function candidate(value: ESTree.Expression, start: number) {
    if (value.type !== 'CallExpression' || imports.name(value.callee) !== 'system') return;
    const run = value.arguments[0];
    if (run?.type !== 'ArrowFunctionExpression' && run?.type !== 'FunctionExpression') return;
    // Lexical receiver state and direct eval cannot be proven safe by identifier resolution.
    if (/\b(this|super|eval|arguments)\b|new\s*\.\s*target/.test(text(run))) return;
    system(run, start);
  }

  for (const statement of program.body) {
    if (
      statement.type === 'ExportDefaultDeclaration' &&
      statement.declaration.type === 'CallExpression'
    )
      candidate(statement.declaration, statement.start);
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (node?.type !== 'VariableDeclaration' || node.kind !== 'const') continue;
    for (const { id, init } of node.declarations)
      if (init && id.type === 'Identifier') candidate(init, statement.start);
    for (const { id, init } of node.declarations) {
      if (!init || id.type !== 'Identifier') continue;
      const value = definition(init, imports);
      if (value) definitions.set(id.name, value);
    }
  }
  if (helpers.size) {
    const names = [...helpers].map((name) => `${name} as ${prefix}${name}`);
    output.prepend(`import { ${names.join(', ')} } from "koota";\n`);
  }
}
