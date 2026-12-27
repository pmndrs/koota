import type { Node } from 'estree';
import type { ESTree } from 'vite';
import type { Definition } from './types.ts';

/** The name a member expression reads, when it is written out and the read is not optional. */
export function method(node: ESTree.Expression) {
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    !node.optional &&
    node.property.type === 'Identifier'
  )
    return node.property.name;
}

/** Whether the code only takes the value at a node, so a copy serves it as well as the field. */
export function readPosition(node: Node, parents: WeakMap<Node, Node>) {
  const parent = parents.get(node);
  switch (parent?.type) {
    case 'BinaryExpression':
    case 'LogicalExpression':
    case 'ReturnStatement':
    case 'ConditionalExpression':
    case 'TemplateLiteral':
    case 'ArrayExpression':
      return true;
    case 'UnaryExpression':
      return parent.operator !== 'delete';
    case 'IfStatement':
      return parent.test === node;
    case 'VariableDeclarator':
      return parent.init === node;
    case 'Property':
      return parents.get(parent)?.type === 'ObjectExpression' && parent.value === node;
    case 'AssignmentExpression':
      return parent.right === node;
    case 'CallExpression':
    case 'NewExpression':
      return parent.callee !== node;
    case 'MemberExpression':
      return parent.object === node;
    case 'ForOfStatement':
      return parent.right === node;
    case 'SpreadElement':
      return true;
    case 'ArrowFunctionExpression':
      return parent.body === node;
  }
  return false;
}

/** Whether a pattern takes plain values out of a record, each under a name of its own. */
export function destructuresScalars(node: Node, info: Definition) {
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

/** Whether a ?. in a call or in what it is called on can skip it. */
export function chained(node: ESTree.Node): boolean {
  if (node.type === 'MemberExpression') return node.optional || chained(node.object);
  return node.type === 'CallExpression' && (node.optional || chained(node.callee));
}
