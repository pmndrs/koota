import type { Reference, Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import type { Definition } from './definitions.ts';
import { leanElements } from './elements.ts';

type Parents = WeakMap<Node, Node>;

/** Whether the code only takes the value at a node, so a copy serves it as well as the field. */
export function readPosition(node: Node, parents: Parents) {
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

/** A nested block can shadow the callback's cursor at the point of the read. */
function visible(variable: Variable, at: Reference) {
  for (let scope: Reference['from'] | null = at.from; scope; scope = scope.upper) {
    const found = scope.set.get(variable.name);
    if (found) return found === variable;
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

/**
 * A snapshot uses array indices and a cursor uses $0, $1 and so on, or at. Only replace
 * a whole read when its result is already a scalar at this point in the walk.
 */
function inspectRead(node: Node, info: Definition, parents: Parents) {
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
  if (
    !component.computed ||
    key.type !== 'Literal' ||
    typeof key.value !== 'number' ||
    !Number.isInteger(key.value) ||
    key.value < 0 ||
    key.value >= size
  )
    return;
  // A cursor names the elements of a tuple of up to sixteen. A longer one is read with at.
  return {
    node: component,
    suffix: size > 16 ? `.${name}.at(${key.value})` : `.${name}.$${key.value}`,
  };
}

/**
 * The fields a mark takes for something the plugin could not read from their defaults: a tuple
 * or a value for the first names and a value alone for the rest. The trait confirms them when
 * the query is made.
 */
export type Needs = { tuples: Set<string>; values: Set<string> };

type Reads = { parents: Parents; variables: WeakMap<object, Variable>; needs: Needs };

/** Notes what a mark takes a field for. */
function assume(reads: Reads, kind: keyof Needs, name: string) {
  reads.needs[kind].add(name);
  return true;
}

/** Whether the code takes something out of what is at this node, as out of a cursor or an object. */
function opened(node: Node, { parents }: Reads) {
  const parent = parents.get(node);
  return parent?.type === 'MemberExpression' && parent.object === node;
}

/**
 * Whether the code could have a plain value at this node. It has a cursor or an object in mind
 * when it takes something out of what is here, or out of a name it keeps that under.
 */
function plain(node: Node, reads: Reads) {
  if (opened(node, reads)) return false;
  const parent = reads.parents.get(node);
  return (
    parent?.type !== 'VariableDeclarator' ||
    parent.id.type !== 'Identifier' ||
    everyUse(parent.id, reads, (use) => !opened(use, reads))
  );
}

/** Whether every use of a name passes the test. The declaration that gives it its value is no use. */
function everyUse(name: Node, { variables }: Reads, test: (use: Node) => boolean) {
  const variable = variables.get(name);
  return (
    !!variable &&
    variable.references.every((ref) => (ref.isWrite() ? ref.init : test(ref.identifier as Node)))
  );
}

/** Whether a pattern only takes values out of what it is given, each under a plain name. */
function takes(pattern: Node, allows: (key: string, name: Node) => boolean) {
  return (
    pattern.type === 'ObjectPattern' &&
    pattern.properties.every(
      (property) =>
        property.type === 'Property' &&
        !property.computed &&
        property.key.type === 'Identifier' &&
        property.value.type === 'Identifier' &&
        allows(property.key.name, property.value)
    )
  );
}

/** Whether a name is $0, $1 and so on, within a tuple of this size. */
function isElement(name: string, size: number) {
  return /^\$(0|[1-9]\d*)$/.test(name) && Number(name.slice(1)) < size;
}

/**
 * Whether the code at this node only reads from a tuple cursor. Its elements, at and read hand
 * out numbers or a copy. Anything else can reach the column, so it counts as a write.
 */
function readsTuple(node: Node, size: number, reads: Reads): boolean {
  const parent = reads.parents.get(node);
  if (parent?.type === 'VariableDeclarator' && parent.init === node)
    return takes(parent.id, (key) => isElement(key, size));
  if (
    parent?.type !== 'MemberExpression' ||
    parent.object !== node ||
    parent.computed ||
    parent.property.type !== 'Identifier'
  )
    return false;
  const name = parent.property.name;
  if (isElement(name, size)) return readPosition(parent, reads.parents);
  const call = reads.parents.get(parent);
  return (
    (name === 'at' || name === 'read') && call?.type === 'CallExpression' && call.callee === parent
  );
}

/**
 * Whether the code at this node only reads numbers out of an object that the schema writes out.
 * A member that is a number comes out as a copy.
 */
function readsObject(node: Node, members: Set<string>, reads: Reads): boolean {
  const parent = reads.parents.get(node);
  if (parent?.type === 'VariableDeclarator' && parent.init === node)
    return takes(parent.id, (key) => members.has(key));
  return (
    parent?.type === 'MemberExpression' &&
    parent.object === node &&
    !parent.computed &&
    parent.property.type === 'Identifier' &&
    members.has(parent.property.name) &&
    readPosition(parent, reads.parents)
  );
}

/**
 * The size of a field that may hand out a tuple cursor. A typed field of unknown shape counts as
 * one of any size, since what reads a tuple cannot write a number.
 */
function tupleSize(info: Definition, name: string) {
  return info.tuples?.get(name) ?? (info.typed?.has(name) ? Infinity : undefined);
}

/**
 * A number taken out of a record is a copy. A tuple taken out is still its cursor, and an object
 * is still the one the record holds.
 */
function takesFields(pattern: Node, info: Definition, reads: Reads) {
  return takes(pattern, (key, name) => {
    if (info.fields?.has(key) || info.members?.has(key)) return true;
    const members = info.objects?.get(key);
    if (members) return everyUse(name, reads, (use) => readsObject(use, members, reads));
    const size = tupleSize(info, key);
    const unread = info.open?.has(key) || info.typed?.has(key);
    if (!size && !unread) return false;
    // Read as a tuple, the name is a cursor that is only read. Otherwise the name has to hold a
    // value, which the pattern took a copy of.
    if (everyUse(name, reads, (use) => readsTuple(use, size ?? Infinity, reads)))
      return !!size || assume(reads, 'tuples', key);
    return (
      !!unread && everyUse(name, reads, (use) => plain(use, reads)) && assume(reads, 'values', key)
    );
  });
}

/**
 * Whether the code at this node only reads from a record. That holds for a number read where its
 * value is used, for a tuple or an object field that is only read, and for a pattern that takes
 * such fields out.
 */
function readsRecord(node: Node, info: Definition, reads: Reads): boolean {
  const parent = reads.parents.get(node);
  if (parent?.type === 'VariableDeclarator' && parent.init === node)
    return takesFields(parent.id, info, reads);
  if (
    parent?.type !== 'MemberExpression' ||
    parent.object !== node ||
    parent.computed ||
    parent.property.type !== 'Identifier'
  )
    return false;
  const name = parent.property.name;
  if (info.fields?.has(name) || info.members?.has(name)) return readPosition(parent, reads.parents);
  const members = info.objects?.get(name);
  if (members) return readsObject(parent, members, reads);
  const size = tupleSize(info, name);
  const unread = info.open?.has(name) || info.typed?.has(name);
  if (!size && !unread) return false;
  if (readsTuple(parent, size ?? Infinity, reads)) return !!size || assume(reads, 'tuples', name);
  return (
    !!unread &&
    readPosition(parent, reads.parents) &&
    plain(parent, reads) &&
    assume(reads, 'values', name)
  );
}

type Analysis = {
  known: (term: ESTree.Node | Node) => Definition | undefined;
  /** How many callback arguments a term the walk cannot read through takes, when that is known. */
  handed: (term: ESTree.Argument) => number | undefined;
  variables: WeakMap<object, Variable>;
  parents: Parents;
  /** Reads that already come from a cursor. */
  projected: WeakSet<Node>;
};

/**
 * Reads a walk's callback against the terms of its query, which say what each parameter holds.
 * A read by entity of a trait of the walk becomes a read of the callback's own record, and a
 * term the callback only reads is noted as an input. Says whether the body changed.
 */
export function projectReads(
  output: MagicString,
  callback: ESTree.ArrowFunctionExpression | ESTree.Function,
  terms: ESTree.Argument[],
  { known, handed, variables, parents, projected }: Analysis,
  {
    prefix,
    inputs,
    shared,
    elements,
  }: {
    prefix?: string;
    /** Rewrite at and set with a written index to the form with no index check. */
    elements?: boolean;
    /** Gets each term the callback only reads, with what that takes its fields for. */
    inputs?: Map<ESTree.Argument, Needs>;
    /** The callback has a name, so other code may call it and its body stays as written. */
    shared?: boolean;
  }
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
    // A trait that holds data hands one record, which the callback can be read for. So does an
    // ordered list, which reports every edit of its own, so that no walk writes it.
    if (
      info?.fields ||
      (!prefix && (info?.kind === 'ordered' || (info?.kind === 'trait' && info.tag === false)))
    ) {
      if (slots.has(info)) return false;
      slots.set(info, { term, index: position++ });
      continue;
    }
    // Such a term is left as it is, but the arguments after it still have to be counted.
    const places = prefix ? undefined : handed(term);
    if (places === undefined) return false;
    position += places;
  }

  if (elements) leanElements(output, callback, slots, parents, variables);
  const table = [...slots.keys()].some((info) => info.table);
  const owner = entity?.type === 'Identifier' ? variables.get(entity) : undefined;
  const replacements = new Map<Node, string>();
  const calls: Node[] = [];
  const used = new Set<Definition>();
  const fn = callback as unknown as Node;
  if (!shared && owner && !owner.references.some((ref) => ref.isWrite())) {
    for (const ref of owner.references) {
      if (
        ref.identifier.type !== 'Identifier' ||
        ref.from.variableScope.block !== fn ||
        ref.identifier.range![0] < callback.body.start
      )
        continue;
      const callee = parents.get(ref.identifier);
      if (
        callee?.type !== 'MemberExpression' ||
        callee.computed ||
        callee.object !== ref.identifier ||
        callee.property.type !== 'Identifier' ||
        callee.property.name !== 'get'
      )
        continue;
      const call = parents.get(callee);
      if (call?.type !== 'CallExpression' || call.callee !== callee || call.arguments.length !== 1)
        continue;
      const info = known(call.arguments[0]);
      if (!info) continue;
      const slot = slots.get(info);
      if (!slot) continue;
      const read = inspectRead(call, info, parents);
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
      replacements.set(read.node, cursor + read.suffix);
      calls.push(call);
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
  for (const call of calls) projected.add(call);
  for (const [node, name] of replacements) output.overwrite(node.range![0], node.range![1], name);

  // An input the callback only reads is one a person would have marked. A walk of records
  // stored by entity id has no order to keep, since the engine regroups it by page by itself.
  // A record the callback has no name for is out of its reach, unless the callback can take its
  // arguments as a list.
  const listed =
    callback.params.some((param) => param.type === 'RestElement') ||
    (callback.type !== 'ArrowFunctionExpression' &&
      /\barguments\b/.test(output.original.slice(callback.start, callback.end)));
  if (inputs && !listed) {
    for (const [info, { term, index }] of slots) {
      const param = callback.params[index] as Node | undefined;
      const reads = {
        parents,
        variables,
        needs: { tuples: new Set<string>(), values: new Set<string>() },
      };
      if (
        param === undefined ||
        info.kind === 'ordered' ||
        (param.type === 'Identifier'
          ? everyUse(param, reads, (use) => readsRecord(use, info, reads))
          : takesFields(param, info, reads))
      )
        inputs.set(term, reads.needs);
    }
  }
  return replacements.size > 0;
}
