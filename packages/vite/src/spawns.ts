import type { ESTree } from 'vite';

/**
 * The values of a literal by field, in the order they run, when each can be passed on its own.
 * A spread, a getter or a computed key decides its fields when it runs. A function takes its
 * name from the field it is written in. Such a literal is passed whole.
 */
export function literalFields(node: ESTree.Expression) {
  if (node.type !== 'ObjectExpression' || !node.properties.length) return;
  const fields = new Map<string, ESTree.Expression>();
  for (const property of node.properties) {
    if (
      property.type !== 'Property' ||
      property.computed ||
      property.kind !== 'init' ||
      property.key.type !== 'Identifier' ||
      property.key.name === '__proto__' ||
      fields.has(property.key.name) ||
      /Function|Class/.test(property.value.type)
    )
      return;
    fields.set(property.key.name, property.value);
  }
  return fields;
}
