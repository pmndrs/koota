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
 * Rewrites at and set with an index shown to be inside the tuple to the form with no index check,
 * so development runs what production does. An index written out, or a constant that names one,
 * becomes the element's own property in a tuple of up to sixteen. Any other index shown to be
 * inside, and every one in a longer tuple, goes to $at and $set, which are at and set without the
 * check. Each form reports a change as set does. Only a cursor the callback is handed, or a name
 * it keeps one under, is rewritten.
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

/** The uses of a name that is given one value and never another. A var can be declared twice. */
function uses(name: Node, { variables }: Scope) {
  const variable = variables.get(name);
  if (variable?.defs.length !== 1 || variable.references.some((ref) => ref.isWrite() && !ref.init))
    return [];
  return variable.references.filter((ref) => !ref.isWrite()).map((ref) => ref.identifier as Node);
}

/** The statement that alone gives a variable its name, with nothing taken apart. */
function declarator(variable: Variable | undefined) {
  const node = variable?.defs.length === 1 ? (variable.defs[0].node as Node) : undefined;
  return node?.type === 'VariableDeclarator' && node.id === variable!.identifiers[0]
    ? node
    : undefined;
}

/** The whole number a node is, written out or under a constant's name. */
function whole(node: Node | null | undefined, { variables, parents }: Scope) {
  if (node?.type === 'Identifier') {
    const named = declarator(variables.get(node));
    const list = named && parents.get(named);
    node = list?.type === 'VariableDeclaration' && list.kind === 'const' ? named!.init : null;
  }
  return node?.type === 'Literal' && Number.isInteger(node.value)
    ? (node.value as number)
    : undefined;
}

/**
 * Whether a name counts a for loop through indices inside a tuple of this size, at this use. The
 * loop starts it at a whole number, steps it one way by a whole number and tests it against the
 * end it heads for. Nothing else writes it, and the use is in the loop's body and not in a
 * function the body makes.
 */
function counted(index: Node, size: number, scope: Scope) {
  const { variables, parents } = scope;
  const variable = variables.get(index);
  const start = declarator(variable);
  const loop = start && parents.get(parents.get(start)!);
  if (
    !variable ||
    !start ||
    loop?.type !== 'ForStatement' ||
    loop.init !== parents.get(start) ||
    !loop.test ||
    !loop.update
  )
    return false;
  const inside = (node: Node, within: Node) =>
    node.range![0] >= within.range![0] && node.range![1] <= within.range![1];
  const from = whole(start.init, scope);
  const { test, update } = loop;
  const is = (node: Node) => node.type === 'Identifier' && variables.get(node) === variable;
  const step =
    update.type === 'UpdateExpression' && is(update.argument)
      ? update.operator === '++'
        ? 1
        : -1
      : update.type === 'AssignmentExpression' && is(update.left)
        ? (whole(update.right, scope) ?? 0) *
          (update.operator === '+=' ? 1 : update.operator === '-=' ? -1 : 0)
        : 0;
  if (from === undefined || from < 0 || from >= size || !step) return false;
  if (test.type !== 'BinaryExpression' || !is(test.left)) return false;
  const end = whole(test.right, scope);
  if (end === undefined) return false;
  const bounded =
    step > 0
      ? (test.operator === '<' && end <= size) || (test.operator === '<=' && end < size)
      : (test.operator === '>=' && end >= 0) || (test.operator === '>' && end >= -1);
  return (
    bounded &&
    variable.references.every((ref) =>
      ref.isWrite()
        ? ref.init || inside(ref.identifier as Node, update)
        : ref.from.variableScope === variable.scope.variableScope
    ) &&
    inside(index, loop.body)
  );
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
    index.type === 'SpreadElement' ||
    value?.type === 'SpreadElement'
  )
    return;
  const [start, end] = member.property.range!;
  const constant = whole(index, scope);
  if (constant === undefined ? !counted(index, size, scope) : constant < 0 || constant >= size)
    return;
  if (constant === undefined || size > 16) return void output.overwrite(start, end, '$' + name);
  const element = '$' + constant;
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
