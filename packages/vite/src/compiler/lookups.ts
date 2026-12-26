import type { Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type { ESTree } from 'vite';
import type { Compilation } from './types.ts';
import { method, readPosition } from './uses.ts';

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
function onlyReadsList(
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

/**
 * Looks up the owners of a key through a function made for the identifier, which takes the
 * world and the key and can hand out one list for many lookups. That holds only where the code
 * reads the list and does nothing else with it. The receiver can be anything with a lookupAll,
 * which that function finds out when it runs.
 */
export function lookupOwners({ module, emit }: Compilation, call: ESTree.CallExpression) {
  const { callee, arguments: args } = call;
  if (call.optional || callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier')
    return;
  const [pair] = args;
  if (
    method(callee) !== 'lookupAll' ||
    args.length !== 1 ||
    pair.type !== 'CallExpression' ||
    pair.optional ||
    pair.callee.type !== 'Identifier' ||
    module.known(pair.callee)?.kind !== 'identifier' ||
    pair.arguments.length !== 1
  )
    return;
  const [key] = pair.arguments;
  const identifier = pair.callee.name;
  if (/^(SpreadElement|SequenceExpression)$/.test(key.type) || module.late.has(identifier)) return;
  const node = call as unknown as Node;
  if (module.runsEarly(node) || !onlyReadsList(node, module.parents, module.variables)) return;
  const reader = emit.lift(
    module.readyAt.get(identifier) ?? module.start,
    `${emit.helper('$compiler')}.createOwnersReader(${identifier})`
  );
  emit.output.overwrite(call.start, key.start, `${reader}(${callee.object.name}, `);
  emit.output.overwrite(key.end, call.end, ')');
}
