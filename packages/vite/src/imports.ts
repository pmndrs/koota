import type { ESTree } from 'vite';

/** Resolve direct and namespace imports without relying on the local spelling of a factory. */
export function kootaImports(program: ESTree.Program) {
  const bindings = new Map<string, string>();
  const namespaces = new Set<string>();
  for (const node of program.body) {
    if (
      node.type !== 'ImportDeclaration' ||
      (node.source.value !== 'koota' && node.source.value !== 'koota/isolated')
    )
      continue;
    for (const spec of node.specifiers) {
      if (spec.type === 'ImportNamespaceSpecifier') namespaces.add(spec.local.name);
      if (spec.type === 'ImportSpecifier' && spec.imported.type === 'Identifier')
        bindings.set(spec.local.name, spec.imported.name);
    }
  }
  return {
    /** Whether the module can define a system or actions, the functions Koota hands a world. */
    hasWorldCallback:
      namespaces.size > 0 ||
      [...bindings.values()].some((name) => name === 'system' || name === 'createActions'),
    name(this: void, callee: ESTree.Expression) {
      if (callee.type === 'Identifier') return bindings.get(callee.name);
      if (
        callee.type === 'MemberExpression' &&
        !callee.computed &&
        callee.object.type === 'Identifier' &&
        namespaces.has(callee.object.name) &&
        callee.property.type === 'Identifier'
      )
        return callee.property.name;
    },
  };
}
