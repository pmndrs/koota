import type { Reference, Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import type { Definition } from './definitions.ts';

type Parents = WeakMap<Node, Node>;

function readPosition(node: Node, parents: Parents) {
  const parent = parents.get(node);
  switch (parent?.type) {
    case 'BinaryExpression':
    case 'LogicalExpression':
    case 'ReturnStatement':
    case 'ConditionalExpression':
    case 'TemplateLiteral':
    case 'ArrayExpression':
      return true;
    case 'VariableDeclarator':
      return parent.init === node;
    case 'Property':
      return parents.get(parent)?.type === 'ObjectExpression' && parent.value === node;
    case 'AssignmentExpression':
      return parent.right === node;
    case 'CallExpression':
      return parent.callee !== node;
    case 'ArrowFunctionExpression':
      return parent.body === node;
  }
  return false;
}

/** A nested block can shadow the callback's cursor at the point of the read. */
function visible(variable: Variable, at: Reference) {
  for (let scope: Reference['from'] | null = at.from; scope; scope = scope.upper) {
    const found = scope.set.get(variable.name);
    if (found) return found === variable;
  }
  return false;
}

function destructuresScalars(node: Node, info: Definition) {
  return (
    node.type === 'ObjectPattern' &&
    node.properties.length > 0 &&
    node.properties.every(
      (property) =>
        property.type === 'Property' &&
        !property.computed &&
        property.key.type === 'Identifier' &&
        info.fields?.has(property.key.name) &&
        property.value.type === 'Identifier'
    )
  );
}

/**
 * A snapshot uses array indices and a cursor uses $0, $1 and so on. Only replace
 * a whole read when its result is already a scalar at this point in the walk.
 */
function inspectRead(node: Node, info: Definition, parents: Parents, snapshot: boolean) {
  const field = parents.get(node);
  if (
    field?.type === 'VariableDeclarator' &&
    field.init === node &&
    destructuresScalars(field.id, info)
  )
    return { node, suffix: '' };
  if (
    field?.type !== 'MemberExpression' ||
    field.object !== node ||
    field.computed ||
    field.property.type !== 'Identifier'
  )
    return;
  const name = field.property.name;
  if (info.fields?.has(name) && readPosition(field, parents)) return { node, suffix: '' };
  const size = info.tuples?.get(name);
  if (!size) return;
  const component = parents.get(field);
  if (
    component?.type !== 'MemberExpression' ||
    component.object !== field ||
    !readPosition(component, parents)
  )
    return;
  const key = component.property;
  if (snapshot) {
    if (
      !component.computed ||
      key.type !== 'Literal' ||
      typeof key.value !== 'number' ||
      !Number.isInteger(key.value) ||
      key.value < 0 ||
      key.value >= size
    )
      return;
    return { node: component, suffix: `.${name}.$${key.value}` };
  }
  if (
    !component.computed &&
    key.type === 'Identifier' &&
    /^\$(0|[1-9]\d*)$/.test(key.name) &&
    Number(key.name.slice(1)) < size
  )
    return { node, suffix: '' };
}

type Analysis = {
  known: (term: ESTree.Node | Node) => Definition | undefined;
  variables: WeakMap<object, Variable>;
  world: Variable;
  projected: WeakSet<object>;
  parents: Parents;
};

export function projectReads(
  output: MagicString,
  callback: ESTree.ArrowFunctionExpression | ESTree.Function,
  terms: ESTree.Argument[],
  { known, variables, parents, world, projected }: Analysis,
  { prefix, inputs, closed }: { prefix?: string; inputs?: WeakSet<ESTree.Argument>; closed?: boolean }
) {
  if (!callback.body) return false;
  const slots = new Map<Definition, { term: ESTree.Argument; index: number }>();
  let position = 0;
  let entity = prefix ? callback.params[0] : undefined;
  for (const term of terms) {
    const info = known(term);
    if (info?.tag) continue;
    // Self, Index and Row occupy a callback position wherever they appear in the query.
    if (!prefix && (info?.kind === 'Self' || info?.kind === 'Index' || info?.kind === 'Row')) {
      if (info.kind === 'Self') entity = callback.params[position];
      position++;
      continue;
    }
    if (!info?.fields || slots.has(info)) return false;
    slots.set(info, { term, index: position++ });
  }

  const table = [...slots.keys()].some((info) => info.table);
  const owner = entity?.type === 'Identifier' ? variables.get(entity) : undefined;
  const replacements = new Map<Node, { value: string; receiver: Node }>();
  const used = new Set<Definition>();
  const fn = callback as unknown as Node;
  if (owner && !owner.references.some((ref) => ref.isWrite())) {
    for (const ref of owner.references) {
      if (
        ref.identifier.type !== 'Identifier' ||
        ref.from.variableScope.block !== fn ||
        ref.identifier.range![0] < callback.body.start
      )
        continue;
      const parent = parents.get(ref.identifier);
      // A world read must use the same world that produced this row.
      const explicit = parent?.type === 'CallExpression';
      const callee = explicit ? parent.callee : parent;
      if (
        callee?.type !== 'MemberExpression' ||
        callee.computed ||
        callee.property.type !== 'Identifier' ||
        callee.property.name !== 'get'
      )
        continue;
      const call = explicit ? parent : parents.get(callee);
      if (call?.type !== 'CallExpression' || call.callee !== callee) continue;
      if (explicit) {
        if (
          variables.get(callee.object) !== world ||
          call.arguments[0] !== ref.identifier ||
          call.arguments.length !== 2
        )
          continue;
      } else if (callee.object !== ref.identifier || call.arguments.length !== 1) continue;
      const info = known(call.arguments[explicit ? 1 : 0]);
      if (!info) continue;
      const slot = slots.get(info);
      if (!slot) continue;
      const read = inspectRead(call, info, parents, true);
      if (!read) continue;
      const { index } = slot;
      let cursor: string;
      if (prefix) cursor = prefix + index;
      else {
        const param = callback.params[index];
        if (param?.type !== 'Identifier') continue;
        const binding = variables.get(param);
        if (!binding || binding.references.some((r) => r.isWrite()) || !visible(binding, ref))
          continue;
        cursor = param.name;
      }
      used.add(info);
      replacements.set(read.node, { value: cursor + read.suffix, receiver: callee.object });
    }
  }

  if (prefix) {
    // An all-sparse each can regroup rows by page and change forEach indices.
    if (entity?.type !== 'Identifier' || !table || used.size !== slots.size) return false;
    const params = [...slots.keys()]
      .map((_, index) => prefix + index)
      .concat(entity.name)
      .join(', ');
    output.overwrite(
      entity.start,
      entity.end,
      entity.start === callback.start ? '(' + params + ')' : params
    );
  }
  for (const [node, { value, receiver }] of replacements) {
    output.overwrite(node.range![0], node.range![1], value);
    // A projected world.get no longer captures the system's world.
    projected.add(receiver);
  }

  // Dropping the last watched input can switch a sparse walk to page order.
  // Only allow that for a closed callback that sees nothing beyond this row.
  const rowOnly =
    closed &&
    position === slots.size &&
    callback.params.length <= slots.size &&
    callback.params.every((param) => param.type === 'Identifier' || param.type === 'ObjectPattern');
  if (inputs && (table || rowOnly)) {
    for (const [info, { term, index }] of slots) {
      const param = callback.params[index];
      if (!param) continue;
      if (destructuresScalars(param as unknown as Node, info)) {
        inputs.add(term);
        continue;
      }
      if (param.type !== 'Identifier') continue;
      const binding = variables.get(param);
      if (!binding || (!binding.references.length && !used.has(info))) continue;
      if (
        binding.references.every(
          (ref) =>
            ref.identifier.type === 'Identifier' &&
            ref.from.variableScope.block === fn &&
            inspectRead(ref.identifier, info, parents, false)
        )
      )
        inputs.add(term);
    }
  }
  return replacements.size > 0;
}
