import type { Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type { ESTree } from 'vite';
import type { Compilation, Definition, Needs, Run, Slots } from './types.ts';
import { method, readPosition } from './uses.ts';
import { recordTerms, walkSlots } from './views.ts';

type Parents = WeakMap<Node, Node>;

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

/**
 * Notes each term a walk's callback only reads, which is one a person would have marked. A walk
 * of records stored by entity id has no order to keep, since the engine regroups it by page by
 * itself. A record the callback has no name for is out of its reach, unless the callback can
 * take its arguments as a list.
 */
export function noteReads(
  { module, emit }: Compilation,
  callback: Run,
  { records }: Slots,
  inputs: Map<ESTree.Argument, Needs>
) {
  const { parents, variables } = module;
  const listed =
    callback.params.some((param) => param.type === 'RestElement') ||
    (callback.type !== 'ArrowFunctionExpression' && /\barguments\b/.test(emit.text(callback)));
  if (listed) return;
  for (const [info, { term, index }] of records) {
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

/** Notes the terms a function only reads when it is handed them as the callback of a walk. */
export function noteCallbackReads(
  c: Compilation,
  callback: Run,
  terms: ESTree.Argument[],
  inputs: Map<ESTree.Argument, Needs>
) {
  const slots = walkSlots(c, callback, terms);
  if (slots) noteReads(c, callback, slots, inputs);
}

/**
 * A view kept under a name serves every walk of it. A term is an input when each walk only
 * reads the term and nothing else is done with the name but to read the size of the view or
 * its first entity, which hands out no record.
 */
export function keptReads(c: Compilation, call: ESTree.CallExpression, declarator: Node | null) {
  const { variables, parents, namedFunction } = c.module;
  const variable = declarator?.type === 'VariableDeclarator' && variables.get(declarator.id);
  if (!variable) return;
  const terms = recordTerms(c, call.arguments);
  let read: Map<ESTree.Argument, Needs> | undefined;
  for (const ref of variable.references) {
    if (ref.init) continue;
    const member = parents.get(ref.identifier as Node) as ESTree.Node | undefined;
    if (
      ref.isWrite() ||
      member?.type !== 'MemberExpression' ||
      (member.object as object) !== ref.identifier
    )
      return;
    const name = method(member);
    if ((name === 'length' || name === 'first') && readPosition(member as Node, parents)) continue;
    const walked = parents.get(member as Node) as ESTree.Node | undefined;
    if (
      name !== 'each' ||
      walked?.type !== 'CallExpression' ||
      walked.callee !== member ||
      walked.arguments.length !== 1 ||
      parents.get(walked as unknown as Node)?.type !== 'ExpressionStatement'
    )
      return;
    const [callback] = walked.arguments;
    const fn =
      callback.type === 'ArrowFunctionExpression' || callback.type === 'FunctionExpression'
        ? callback
        : namedFunction(callback);
    if (!fn) return;
    const found = new Map<ESTree.Argument, Needs>();
    noteCallbackReads(c, fn, terms, found);
    // A term stays when this walk reads it too, with what every walk takes its fields for.
    for (const [term, needs] of read ?? []) {
      const more = found.get(term);
      if (!more) read!.delete(term);
      else
        for (const kind of ['tuples', 'values'] as const)
          for (const name of more[kind]) needs[kind].add(name);
    }
    read ??= found;
  }
  for (const [term, needs] of read ?? []) c.inputs.set(term, needs);
}

/**
 * A term as the query gets it, marked as an input when its walks only read it. Where that
 * rests on what a field holds, the trait says so once it is made, which is when this runs.
 */
export function markedTerm({ emit, on, inputs }: Compilation, term: ESTree.Argument) {
  const needs = on.reads ? inputs.get(term) : undefined;
  if (!needs) return emit.text(term);
  const trait = emit.text(term);
  const read = `${emit.helper('Read')}(${trait})`;
  if (!needs.tuples.size && !needs.values.size) return read;
  const fields = [needs.tuples, needs.values].map((names) => JSON.stringify([...names]));
  const holds = `${emit.helper('$compiler')}.readsCopies(${trait}, ${fields.join(', ')})`;
  return `(${holds} ? ${read} : ${trait})`;
}
