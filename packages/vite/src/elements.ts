import type { Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import type { Definition } from './definitions.ts';

type Scope = {
  output: MagicString;
  parents: WeakMap<Node, Node>;
  variables: WeakMap<object, Variable>;
};

/**
 * Rewrites at and set with a written index inside the tuple to the form with no index check, so
 * development runs what production does. A tuple of up to sixteen has a property for each element.
 * A longer one has $at and $set, which are at and set without the check. Both report a change as
 * set does. Only a cursor the callback is handed, or a name it keeps one under, is rewritten.
 */
export function leanElements(
  output: MagicString,
  callback: ESTree.ArrowFunctionExpression | ESTree.Function,
  slots: Map<Definition, { index: number }>,
  parents: WeakMap<Node, Node>,
  variables: WeakMap<object, Variable>
) {
  const scope = { output, parents, variables };
  for (const [info, { index }] of slots) {
    const param = callback.params[index] as Node | undefined;
    if (!info.tuples?.size || !param) continue;
    if (param.type === 'Identifier') record(param, info.tuples, scope);
    else fields(param, info.tuples, scope);
  }
}

/** The uses of a name that is never given another value. */
function uses(name: Node, { variables }: Scope) {
  const variable = variables.get(name);
  if (!variable || variable.references.some((ref) => ref.isWrite() && !ref.init)) return [];
  return variable.references.filter((ref) => !ref.isWrite()).map((ref) => ref.identifier as Node);
}

/** A name for the whole record. Its tuple fields are reached through it or taken out of it. */
function record(name: Node, tuples: Map<string, number>, scope: Scope) {
  for (const use of uses(name, scope)) {
    const parent = scope.parents.get(use);
    if (parent?.type === 'VariableDeclarator' && parent.init === use) {
      if (parent.id.type === 'Identifier') record(parent.id, tuples, scope);
      else fields(parent.id, tuples, scope);
      continue;
    }
    if (
      parent?.type !== 'MemberExpression' ||
      parent.object !== use ||
      parent.computed ||
      parent.optional ||
      parent.property.type !== 'Identifier'
    )
      continue;
    const size = tuples.get(parent.property.name);
    if (size) tuple(parent, size, scope);
  }
}

/** A pattern that takes fields out of the record, each tuple under a name of its own. */
function fields(pattern: Node, tuples: Map<string, number>, scope: Scope) {
  if (pattern.type !== 'ObjectPattern') return;
  for (const property of pattern.properties) {
    if (
      property.type !== 'Property' ||
      property.computed ||
      property.key.type !== 'Identifier' ||
      property.value.type !== 'Identifier'
    )
      continue;
    const size = tuples.get(property.key.name);
    if (size) for (const use of uses(property.value, scope)) tuple(use, size, scope);
  }
}

/** A place the code has the tuple cursor. It calls at or set there or keeps the cursor by name. */
function tuple(node: Node, size: number, scope: Scope) {
  const { output, parents } = scope;
  const member = parents.get(node);
  if (member?.type === 'VariableDeclarator' && member.init === node) {
    if (member.id.type === 'Identifier')
      for (const use of uses(member.id, scope)) tuple(use, size, scope);
    return;
  }
  if (
    member?.type !== 'MemberExpression' ||
    member.object !== node ||
    member.computed ||
    member.optional ||
    member.property.type !== 'Identifier'
  )
    return;
  const call = parents.get(member);
  if (call?.type !== 'CallExpression' || call.callee !== member || call.optional) return;
  const name = member.property.name;
  const [index, value] = call.arguments;
  if (
    (name !== 'at' && name !== 'set') ||
    call.arguments.length !== (name === 'at' ? 1 : 2) ||
    index.type !== 'Literal' ||
    typeof index.value !== 'number' ||
    !Number.isInteger(index.value) ||
    index.value < 0 ||
    index.value >= size ||
    value?.type === 'SpreadElement'
  )
    return;
  const [start, end] = member.property.range!;
  if (size > 16) return void output.overwrite(start, end, '$' + name);
  const element = '$' + index.value;
  if (name === 'at') return void output.overwrite(start, call.range![1], element);
  // A set becomes an assignment where nothing takes its result and its text is plain enough to
  // cut around the value.
  const text = (from: number, to: number) => output.original.slice(from, to);
  const comma = text(index.range![1], value.range![0]);
  if (
    parents.get(call)?.type !== 'ExpressionStatement' ||
    !/^\s*\(\s*$/.test(text(end, index.range![0])) ||
    !/^\s*,\s*$/.test(comma) ||
    !/^\s*\)$/.test(text(value.range![1], call.range![1]))
  )
    return;
  output.overwrite(start, index.range![1] + comma.indexOf(',') + 1, element + ' =');
  output.remove(value.range![1], call.range![1]);
}
