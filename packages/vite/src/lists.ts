import type { Variable } from 'eslint-scope';
import type { Node } from 'estree';
import { readPosition } from './projection.ts';

/** Another module can do anything with a name it imports. */
function isExported(declarator: Node, parents: WeakMap<Node, Node>) {
  const declaration = parents.get(declarator);
  return !!declaration && parents.get(declaration)?.type === 'ExportNamedDeclaration';
}

/**
 * Whether the code only reads the list at this node, so it cannot tell a list of its own from one
 * it is lent. It may walk the list, take elements or a copy out of it, or keep it under a name
 * whose every use does the same. A list that is written, sorted, returned or passed on could be
 * changed or kept by someone else.
 */
export function onlyReadsList(
  list: Node,
  parents: WeakMap<Node, Node>,
  variables: WeakMap<object, Variable>
): boolean {
  const parent = parents.get(list);
  switch (parent?.type) {
    case 'ForOfStatement':
      return parent.right === list && !parent.await;
    case 'SpreadElement':
      return parents.get(parent)?.type !== 'ObjectExpression';
    case 'VariableDeclarator': {
      if (parent.init !== list || parent.id.type === 'ObjectPattern' || isExported(parent, parents))
        return false;
      // A pattern takes elements out, and its rest is a list of its own.
      if (parent.id.type !== 'Identifier') return true;
      const variable = variables.get(parent.id);
      return (
        !!variable &&
        variable.references.every((ref) =>
          ref.isWrite() ? ref.init : onlyReadsList(ref.identifier as Node, parents, variables)
        )
      );
    }
    case 'MemberExpression':
      break;
    default:
      return false;
  }
  if (parent.object !== list || parent.optional) return false;
  if (parent.computed) return readPosition(parent, parents);
  if (parent.property.type !== 'Identifier') return false;
  const { name } = parent.property;
  if (name === 'length') return readPosition(parent, parents);
  const call = parents.get(parent);
  if (call?.type !== 'CallExpression' || call.callee !== parent || call.optional) return false;
  if (/^(at|includes|indexOf|slice)$/.test(name)) return true;
  // A callback is handed the list itself after the element and its index.
  const [callback] = call.arguments;
  return (
    /^(every|filter|find|findIndex|forEach|map|some)$/.test(name) &&
    callback?.type === 'ArrowFunctionExpression' &&
    callback.params.length <= 2 &&
    callback.params.every((param) => param.type !== 'RestElement')
  );
}
