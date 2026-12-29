import type { Scope, Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import type { Compilation, Host, Kernel, Run } from './types.ts';

/**
 * Makes a walk's callback once and not on every run of its function. That holds for a callback
 * that names nothing made inside the function, which then runs the same wherever it is made.
 * Scratch storage is never shared between a nested walk and the callback it interrupted.
 *
 * A callback of a function declaration stays where it is and is made by the first call. Any
 * other moves ahead of the statement, once every other edit is in, since a rewrite that writes
 * over the end of a callback would take what a move puts there with it. A kernel is made once
 * where its callback is.
 */
export function hoistCallback(
  { emit }: Compilation,
  host: Host,
  call: ESTree.CallExpression,
  callback: Run,
  scope: Scope,
  kernel: Kernel | undefined
) {
  const held = scope.through.filter(
    (ref) =>
      ref.identifier.name === 'arguments' || (ref.resolved && ref.resolved.scope.type !== 'module')
  );
  if (held.length) {
    // The kernel is handed the rows of a walk inside, so the view named there is no part of it.
    const views = new Set(kernel?.nested.map(({ view }) => view));
    if (held.every(({ identifier }) => views.has(identifier as ESTree.Node)))
      kernel!.lift = (value) => emit.lift(host.start, value, call.start, host.lazy);
    return;
  }
  const { output } = emit;
  if (kernel) kernel.lift = (value) => emit.lift(host.start, value, call.start, host.lazy);
  const name = emit.name();
  if (host.lazy) {
    output.appendLeft(host.start, `\nvar ${name};\n`);
    output.appendLeft(callback.start, `(${name} ??= `);
    output.appendRight(callback.end, ')');
    return;
  }
  emit.last(() => {
    output.appendLeft(callback.start, name);
    output.prependRight(callback.start, `const ${name} = `);
    output.appendLeft(callback.end, ';\n');
    output.move(callback.start, callback.end, host.start);
  });
}

/**
 * Keeps each running total of a function in a field, where its walks add to it. Notes the
 * total, which a kernel keeps in a local while it runs.
 */
export function keepTotals({ module, emit, positional, totals }: Compilation, host: Host, run: Run) {
  if (run.body?.type !== 'BlockStatement') return;
  for (const statement of run.body.body) {
    if (statement.type !== 'VariableDeclaration' || statement.kind !== 'let') continue;
    const variable = module.variables.get(statement.declarations[0].id);
    const field = emit.prefix + 'Sum';
    if (
      variable &&
      optimizeAccumulator(emit.output, variable, module.parents, host.walks, positional, field)
    )
      totals.set(variable, field);
  }
}

/**
 * Keep a numeric reduction in a field that V8 can store unboxed. Each invocation owns
 * its object, including when another walk reenters the same system. A positional value was taken
 * out of its literal, so a shorthand there no longer needs its key. Says whether it did.
 */
function optimizeAccumulator(
  output: MagicString,
  variable: Variable,
  parents: WeakMap<object, Node>,
  walks: WeakSet<Node>,
  positional: WeakSet<object>,
  field: string
) {
  const def = variable.defs[0];
  if (
    def?.type !== 'Variable' ||
    def.parent.kind !== 'let' ||
    def.parent.declarations.length !== 1 ||
    def.node.id.type !== 'Identifier' ||
    def.node.init?.type !== 'Literal' ||
    typeof def.node.init.value !== 'number'
  )
    return;

  let reduced = false;
  for (const ref of variable.references) {
    const id = ref.identifier;
    if (id === def.node.id) continue;
    if (id.type !== 'Identifier') return;
    const parent = parents.get(id);
    if (!parent) return;
    const owner = ref.from.variableScope;
    if (owner !== variable.scope && !walks.has(owner.block)) return;
    if (ref.isWrite()) {
      if (!walks.has(owner.block)) return;
      if (
        parent.type !== 'UpdateExpression' &&
        !(
          parent.type === 'AssignmentExpression' &&
          parent.left === id &&
          ['+=', '-=', '*=', '/='].includes(parent.operator)
        )
      )
        return;
      reduced = true;
    } else if (parent.type === 'CallExpression' && parent.callee === id) return;
  }
  if (!reduced) return false;
  // A dedicated key avoids sharing a field representation with unrelated object literals.
  const start = def.parent.range![0];
  output.overwrite(start, start + 3, 'const');
  const [from, to] = def.node.init.range!;
  output.overwrite(from, to, `{ ${field}: ${output.original.slice(from, to)} }`);
  for (const { identifier } of variable.references) {
    if (identifier === def.node.id) continue;
    const parent = parents.get(identifier);
    const short =
      parent?.type === 'Property' &&
      parent.shorthand &&
      parent.value === identifier &&
      !positional.has(identifier);
    const [from, to] = identifier.range!;
    const name = output.original.slice(from, to);
    output.overwrite(from, to, (short ? name + ': ' : '') + name + '.' + field);
  }
  return true;
}
