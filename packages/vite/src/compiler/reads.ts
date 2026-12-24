import type { Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type { Definition } from './definitions.ts';
import { readPosition } from './projection.ts';

type Parents = WeakMap<Node, Node>;

/** What the code uses of a record, and the last node that a read of just that can replace. */
export type Read = { node: Node; pick?: string | string[]; element?: number; optional: boolean };

/** The parent of a node, past the chain a ?. in the node ends. */
function outer(node: Node, parents: Parents) {
  const parent = parents.get(node);
  return parent?.type === 'ChainExpression' ? parents.get(parent) : parent;
}

function chainedTo(node: Node, parents: Parents) {
  const parent = parents.get(node);
  return parent?.type === 'ChainExpression' ? parent : node;
}

/** The field a member expression names, when the schema has it. */
function namedField(member: Node | undefined, object: Node, info: Definition) {
  if (
    member?.type === 'MemberExpression' &&
    member.object === object &&
    !member.computed &&
    member.property.type === 'Identifier' &&
    info.keys?.has(member.property.name)
  )
    return member.property.name;
}

/**
 * Finds the least a read of entity.get(Trait) has to copy. Anything the code could do with the
 * rest of the record keeps it whole. A field is taken alone only where its value is read, since a
 * write or a method call needs the record it belongs to.
 */
export function inspectGet(
  call: Node,
  info: Definition,
  parents: Parents,
  variables: WeakMap<object, Variable>
): Read | undefined {
  if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression') return;
  const chained = !!call.callee.optional;
  // A ?. skips the rest of its chain, so a read that takes one in has to end where the chain does.
  const whole = !chained || parents.get(call)?.type === 'ChainExpression';
  const member = parents.get(call);
  const pick = namedField(member, call, info);
  if (pick !== undefined && member?.type === 'MemberExpression') {
    const optional = !!member.optional;
    const ends = (node: Node) =>
      (!(chained || optional) || parents.get(node)?.type === 'ChainExpression') &&
      readPosition(chainedTo(node, parents), parents);
    const part = parents.get(member);
    if (
      part?.type === 'MemberExpression' &&
      part.object === member &&
      part.computed &&
      !part.optional &&
      part.property.type === 'Literal' &&
      Number.isInteger(part.property.value) &&
      (part.property.value as number) >= 0 &&
      (part.property.value as number) < (info.tuples?.get(pick) ?? 0) &&
      ends(part)
    )
      return { node: part, pick, element: part.property.value as number, optional };
    if (ends(member)) return { node: member, pick, optional };
  }
  if (!whole) return;
  return { node: call, pick: usedFields(call, info, parents, variables), optional: true };
}

/** The fields the code reads of a record it takes apart at once or keeps in a variable. */
function usedFields(
  call: Node,
  info: Definition,
  parents: Parents,
  variables: WeakMap<object, Variable>
): string[] | undefined {
  const declarator = outer(call, parents);
  if (declarator?.type !== 'VariableDeclarator') return;
  const target = declarator.id;
  const names = new Set<string>();
  if (target.type === 'ObjectPattern') {
    for (const property of target.properties) {
      if (
        property.type !== 'Property' ||
        property.computed ||
        property.key.type !== 'Identifier' ||
        !info.keys?.has(property.key.name)
      )
        return;
      names.add(property.key.name);
    }
  } else if (target.type === 'Identifier') {
    const variable = variables.get(target);
    if (!variable || variable.defs.length !== 1) return;
    for (const { identifier } of variable.references) {
      if (identifier === target) continue;
      const user = parents.get(identifier as Node);
      const name = namedField(user, identifier as Node, info);
      if (name !== undefined && !called(user!, parents)) names.add(name);
      else if (!tested(identifier as Node, user)) return;
    }
  }
  // Every field in the order of the schema gives reads that use the same fields one shape.
  if (names.size) return [...info.keys!].filter((name) => names.has(name));
}

/** A method call passes on the record itself. */
function called(member: Node, parents: Parents) {
  const user = outer(member, parents);
  return (
    (user?.type === 'CallExpression' && user.callee.type !== 'Super' && user.callee === member) ||
    (user?.type === 'TaggedTemplateExpression' && user.tag === member)
  );
}

/** Whether the code only asks if there is a record. */
function tested(node: Node, user: Node | undefined) {
  switch (user?.type) {
    case 'UnaryExpression':
      return user.operator === '!';
    case 'IfStatement':
    case 'ConditionalExpression':
      return user.test === node;
    case 'LogicalExpression':
      return user.operator === '&&' && user.left === node;
    case 'BinaryExpression': {
      if (/^[!=]==$/.test(user.operator)) return true;
      // A loose comparison asks the record for a value unless the other side is null or undefined.
      const other = user.left === node ? user.right : user.left;
      const nothing =
        other.type === 'Literal'
          ? other.value === null
          : other.type === 'Identifier' && other.name === 'undefined';
      return nothing && /^[!=]=$/.test(user.operator);
    }
  }
  return false;
}
