import { analyze, type Variable } from 'eslint-scope';
import type { Node, Program } from 'estree';
import { walk } from 'estree-walker';
import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import type { kootaImports } from './imports.ts';

type Fn = Extract<
  Node,
  { type: 'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression' }
>;
type Call = Extract<Node, { type: 'CallExpression' }>;

function isFn(node: Node | null | undefined): node is Fn {
  return (
    node?.type === 'FunctionDeclaration' ||
    node?.type === 'FunctionExpression' ||
    node?.type === 'ArrowFunctionExpression'
  );
}

/** The name behind the last dot. */
function memberName(node: Node) {
  if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier')
    return node.property.name;
}

/** What a method does with the traits it is given, on an entity, a world, a query or a machine. */
function effectOf(method: string) {
  switch (method) {
    case 'get':
    case 'targetFor':
    case 'targetsFor':
      return 'gets';
    case 'set':
    case 'upsert':
    case 'markChanged':
      return 'sets';
    case 'add':
    case 'spawn':
    case 'enter':
      return 'adds';
    case 'remove':
      return 'removes';
  }
}

/**
 * Has each function at the top of a module tell which traits its code gets, sets, adds and removes,
 * and which functions it calls. A tool reads that from the function by `Symbol.for('koota.effects')`
 * and follows the calls from there, so a module only ever speaks for its own code.
 *
 * What it tells is a function that lists names as the code has them, which costs a running app
 * nothing. Not all of them have to be traits or functions that touch one. That shows once they are
 * values. A trait or a function that the code is handed has no name to give.
 */
export function reportEffects(
  output: MagicString,
  program: ESTree.Program,
  factory: ReturnType<typeof kootaImports>['name']
) {
  const ast = program as unknown as Program;
  const variables = new WeakMap<object, Variable>();
  /** Names that stand for another value later on, which would be told of in place of this one. */
  const reassigned = new Set<object>();
  for (const { variables: declared } of analyze(ast, { ecmaVersion: 2025, sourceType: 'module' })
    .scopes)
    for (const variable of declared)
      for (const reference of variable.references) {
        variables.set(reference.identifier, variable);
        if (reference.isWrite() && !reference.init)
          for (const name of variable.identifiers) reassigned.add(name);
      }

  /** The value of a const, or the pattern that takes it apart. */
  const declarator = (node: Node) => {
    const definition = variables.get(node)?.defs[0];
    return definition?.type === 'Variable' ? definition.node : undefined;
  };

  /** How any code of the module can name a value, unless it is made inside of a function. */
  function pathOf(node: Node): string | undefined {
    if (node.type === 'Identifier')
      return variables.get(node)?.scope.type === 'module' ? node.name : undefined;
    const member = memberName(node);
    const object = member && node.type === 'MemberExpression' && pathOf(node.object);
    return object ? `${object}?.${member}` : undefined;
  }

  /** Names what made a set of commands, as `actions` in `actions(world)`. */
  function makerOf(node: Node | null | undefined): string | undefined {
    if (node?.type === 'CallExpression') return pathOf(node.callee);
    if (node?.type !== 'Identifier') return;
    const declared = declarator(node);
    return declared?.id.type === 'Identifier' ? makerOf(declared.init) : undefined;
  }

  /** Names the traits that an argument can stand for, as `Health` in `Health({ amount: 1 })`. */
  function traitsOf(node: Node | null | undefined, seen = new Set<Node>()): string[] {
    if (!node || seen.has(node)) return [];
    seen.add(node);
    if (node.type === 'CallExpression') return traitsOf(node.callee, seen);
    if (node.type === 'ConditionalExpression')
      return [node.consequent, node.alternate].flatMap((value) => traitsOf(value, seen));
    // A trait can stand in a list with its value.
    if (node.type === 'ArrayExpression')
      return node.elements.flatMap((value) => traitsOf(value, seen));
    const path = pathOf(node);
    if (path) return [path];
    return node.type === 'Identifier' ? traitsOf(declarator(node)?.init, seen) : [];
  }

  function effectsOf(start: Node): string {
    const found = new Map<string, Set<string>>();
    const seen = new Set<Node>();
    const add = (kind: string, name: string | undefined) => {
      if (name) found.set(kind, (found.get(kind) ?? new Set()).add(name));
    };

    /** Follows a function that is called or handed on. One inside of a function is read as well. */
    function follow(node: Node) {
      const member = memberName(node);
      const maker = member && node.type === 'MemberExpression' && makerOf(node.object);
      if (maker) return add('calls', `[${maker}, ${JSON.stringify(member)}]`);
      if (node.type !== 'Identifier') return isFn(node) ? read(node) : add('calls', pathOf(node));

      const definition = variables.get(node)?.defs[0];
      if (definition?.type === 'Variable' && definition.node.id.type === 'ObjectPattern') {
        const from = makerOf(definition.node.init);
        for (const part of definition.node.id.properties) {
          if (!from || part.type !== 'Property' || part.key.type !== 'Identifier') continue;
          if (part.value === definition.name)
            add('calls', `[${from}, ${JSON.stringify(part.key.name)}]`);
        }
      } else if (pathOf(node)) add('calls', node.name);
      else if (definition?.type === 'FunctionName') read(definition.node);
      else if (definition?.type === 'Variable' && isFn(definition.node.init))
        read(definition.node.init);
    }

    function read(node: Node) {
      if (seen.has(node)) return;
      seen.add(node);
      walk(node, {
        enter(node) {
          if (node.type !== 'CallExpression') return;
          if (factory(node.callee as ESTree.Expression)) return;
          follow(node.callee);
          const method = memberName(node.callee) ?? '';
          const kind = effectOf(method);
          for (const input of node.arguments) {
            if (kind) {
              for (const name of traitsOf(input)) add(kind, name);
            } else if (
              input.type === 'Identifier' &&
              !/^(?:query|queryFirst|has|lookup|lookupAll)$/.test(method)
            )
              follow(input);
          }
        },
      });
    }

    follow(start);
    const lists = [...found].map(([kind, names]) => `${kind}: [${[...names].join(', ')}]`);
    return `() => ({${lists.join(', ')}})`;
  }

  /** The commands that a set of actions hands back, by name. */
  function commandsOf(make: Node) {
    if (!isFn(make)) return '{}';
    let commands: Node | null | undefined = make.body;
    if (commands?.type === 'BlockStatement')
      commands = commands.body.find((node) => node.type === 'ReturnStatement')?.argument;
    if (commands?.type !== 'ObjectExpression') return '{}';
    const reports = commands.properties.flatMap((property) =>
      property.type === 'Property' && !property.computed && property.key.type === 'Identifier'
        ? [`${property.key.name}: ${effectsOf(property.value)}`]
        : []
    );
    return `{ ${reports.join(', ')} }`;
  }

  /**
   * What a value at the top of the module tells, if it is a function, a system or a set of actions.
   * A system tells it even of nothing, so that nothing is not taken for unknown.
   */
  function reportOf(value: Node | null | undefined) {
    if (isFn(value)) {
      const report = effectsOf(value);
      return report === '() => ({})' ? undefined : report;
    }
    const kind = value?.type === 'CallExpression' && factory(value.callee as ESTree.Expression);
    const [run] = kind ? (value as Call).arguments : [];
    if (kind === 'system' && run) return effectsOf(run);
    if (kind === 'createActions' && run) return commandsOf(run);
  }

  // An app can have a trait named Symbol or Object.
  const key = 'globalThis.Symbol.for("koota.effects")';
  const reports: string[] = [];
  for (const statement of ast.body) {
    const isDefault = statement.type === 'ExportDefaultDeclaration';
    const node = (
      isDefault || statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    ) as Node | null;
    if (isDefault && node?.type === 'CallExpression') {
      const { start, end } = node as Call & { start: number; end: number };
      const report = reportOf(node);
      if (!report) continue;
      output.prependLeft(start, 'globalThis.Object.assign(');
      output.appendRight(end, `, { [${key}]: ${report} })`);
    }
    const made =
      node?.type === 'VariableDeclaration'
        ? node.declarations.map(({ id, init }) => ({ id, value: init }))
        : node?.type === 'FunctionDeclaration'
          ? [{ id: node.id, value: node }]
          : [];
    for (const { id, value } of made) {
      const report = id?.type === 'Identifier' && !reassigned.has(id) && reportOf(value);
      if (report) reports.push(`[${id.name}, ${report}]`);
    }
  }
  // A frozen function takes nothing. What it does is then unknown to a tool.
  if (reports.length > 0)
    output.append(
      `\n;[${reports.join(', ')}].forEach(([made, effects]) => globalThis.Object.isExtensible(made) && globalThis.Object.assign(made, { [${key}]: effects }));\n`
    );
}
