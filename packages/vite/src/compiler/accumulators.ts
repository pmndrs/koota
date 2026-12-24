import type { Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type MagicString from 'magic-string';

/**
 * Keep a numeric reduction in a field that V8 can store unboxed. Each invocation owns
 * its object, including when another walk reenters the same system. A positional value was taken
 * out of its literal, so a shorthand there no longer needs its key. Says whether it did.
 */
export function optimizeAccumulator(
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
