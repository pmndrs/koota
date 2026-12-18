import type { Reference, Variable } from 'eslint-scope';
import type { Node } from 'estree';
import { walk } from 'estree-walker';
import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import type { Definition } from './definitions.ts';

function readPosition(node: Node, parent: Node | null) {
  switch (parent?.type) {
    case 'BinaryExpression':
    case 'LogicalExpression':
    case 'ReturnStatement':
    case 'VariableDeclarator':
    case 'ConditionalExpression':
    case 'TemplateLiteral':
      return true;
    case 'AssignmentExpression':
      return parent.right === node;
    case 'CallExpression':
      return parent.callee !== node;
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

/**
 * A scalar read on the current row can use the cursor passed to each. Keep snapshots,
 * tuples, other entities and explicit set calls, including their notification timing.
 */
export function projectReads(
  output: MagicString,
  callback: ESTree.ArrowFunctionExpression,
  terms: ESTree.Argument[],
  {
    known,
    variables,
    references,
  }: {
    known: (term: ESTree.Node) => Definition | undefined;
    variables: WeakMap<object, Variable>;
    references: WeakMap<object, Reference>;
  },
  prefix?: string
) {
  const slots = new Map<Definition, number>();
  for (const term of terms) {
    const info = known(term);
    if (info?.tag) continue;
    if (!info?.fields || slots.has(info)) return false;
    slots.set(info, slots.size);
  }
  const entity = callback.params[prefix ? 0 : slots.size];
  if (entity?.type !== 'Identifier') return false;
  const owner = variables.get(entity);
  if (!owner || owner.references.some((ref) => ref.isWrite())) return false;
  const replacements = new Map<ESTree.CallExpression, string>();
  const used = new Set<number>();
  const values = new WeakSet<Node>();
  walk(callback.body as unknown as Node, {
    enter(raw, parent) {
      if (raw.type === 'ObjectExpression')
        for (const property of raw.properties) values.add(property);
      const node = raw as unknown as ESTree.Node;
      if (
        node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression' ||
        node.type === 'FunctionDeclaration' ||
        node.type === 'ClassExpression' ||
        node.type === 'ClassDeclaration'
      )
        return this.skip();
      if (
        node.type !== 'MemberExpression' ||
        node.object.type !== 'CallExpression' ||
        node.computed ||
        node.property.type !== 'Identifier'
      )
        return;
      if (
        !readPosition(raw, parent) &&
        !(parent?.type === 'Property' && values.has(parent) && parent.value === raw)
      )
        return;
      const read = node.object;
      const callee = read.callee;
      if (
        callee.type !== 'MemberExpression' ||
        callee.computed ||
        callee.property.type !== 'Identifier' ||
        callee.property.name !== 'get' ||
        variables.get(callee.object) !== owner ||
        read.arguments.length !== 1
      )
        return;
      const info = known(read.arguments[0]);
      if (!info?.fields?.has(node.property.name)) return;
      const index = slots.get(info);
      if (index === undefined) return;
      if (prefix) {
        used.add(index);
        replacements.set(read, prefix + index);
      } else {
        const param = callback.params[index];
        if (param?.type !== 'Identifier') return;
        const binding = variables.get(param);
        if (
          !binding ||
          binding.references.some((ref) => ref.isWrite()) ||
          !visible(binding, references.get(callee.object)!)
        )
          return;
        replacements.set(read, param.name);
      }
    },
  });
  if (!replacements.size) return false;
  if (prefix) {
    // Do not widen a walk to pass unused cursors.
    if (used.size !== slots.size) return false;
    // An all-sparse each can regroup rows by page and change forEach indices.
    if (![...slots.keys()].some((info) => info.table)) return false;
    const params = [...slots.values()]
      .map((index) => prefix + index)
      .concat(entity.name)
      .join(', ');
    output.overwrite(
      entity.start,
      entity.end,
      entity.start === callback.start ? '(' + params + ')' : params
    );
  }
  for (const [read, name] of replacements) output.overwrite(read.start, read.end, name);
  return true;
}
