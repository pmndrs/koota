import type { Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import type { Definition } from './definitions.ts';

/** A walk's callback that can also be written as a loop over columns. */
export type Kernel = {
  callback: ESTree.ArrowFunctionExpression;
  /** The name each record goes by, in the order the query hands them over. */
  records: string[];
  /** The fields read or written, each with the record's place and the name of its column. */
  columns: Map<string, { record: number; field: string }>;
  /** What stands in the body where a column takes its place. */
  edits: { node: ESTree.Node; text: string }[];
  /** Makes the kernel once, where the callback itself is made once. */
  lift?: (value: string) => string;
};

/**
 * Reads a callback for a kernel, which is the same work written as a loop over the rows of one
 * table, against the columns that tables() hands out. The engine runs the kernel when the walk is
 * of whole columns nobody observes and the callback otherwise, so both have to do the same.
 *
 * That holds when every term is a trait whose schema is written out and the callback only
 * reaches a record for its fields: a value by its name, and an element of a tuple by $0 or by at
 * with a written index. A record the callback hands on, keeps under another name or reads inside
 * a nested function has no column to stand in for it, and the walk is then left as written.
 */
export function readKernel(
  callback: ESTree.Node,
  terms: ESTree.Argument[],
  known: (term: ESTree.Node) => Definition | undefined,
  parents: WeakMap<Node, Node>,
  variables: WeakMap<object, Variable>,
  prefix: string
): Kernel | undefined {
  if (callback.type !== 'ArrowFunctionExpression' || callback.async) return;
  const traits: Definition[] = [];
  for (const term of terms) {
    const info = known(term);
    if (info?.kind !== 'trait') return;
    if (info.tag) continue;
    if (info.tag !== false || !info.keys) return;
    traits.push(info);
  }
  if (!traits.length || callback.params.length > traits.length) return;

  const kernel: Kernel = { callback, records: [], columns: new Map(), edits: [] };
  for (let record = 0; record < traits.length; record++) {
    const param = callback.params[record];
    kernel.records.push(`${prefix}p${record}`);
    if (!param) continue;
    if (param.type !== 'Identifier') return;
    const variable = variables.get(param);
    if (!variable) return;
    for (const ref of variable.references) {
      if (ref.from.variableScope.block !== (callback as unknown as Node)) return;
      const edit = column(ref.identifier as Node, traits[record], parents);
      if (!edit) return;
      const name = `${prefix}c${record}_${edit.field}`;
      kernel.columns.set(name, { record, field: edit.field });
      kernel.edits.push({ node: edit.node, text: `${name}[${edit.at(`${prefix}row`)}]` });
    }
  }

  // A return ends one row. One that hands a value back, a var and a nested function are rare in a
  // walk and are left to the callback.
  let plain = true;
  const visit = (node: ESTree.Node) => {
    if (!plain) return;
    if (node !== callback && /Function|Class/.test(node.type)) plain = false;
    else if (node.type === 'VariableDeclaration' && node.kind === 'var') plain = false;
    else if (node.type === 'ThisExpression' || node.type === 'Super') plain = false;
    else if (node.type === 'ReturnStatement') {
      if (node.argument) plain = false;
      else kernel.edits.push({ node, text: `continue ${prefix}rows;` });
    }
    for (const key in node) {
      const child = (node as unknown as Record<string, unknown>)[key];
      if (key === 'parent' || !child || typeof child !== 'object') continue;
      for (const item of Array.isArray(child) ? child : [child])
        if (item && typeof (item as ESTree.Node).type === 'string') visit(item as ESTree.Node);
    }
  };
  visit(callback.body);
  return plain ? kernel : undefined;
}

/** The node a use of a record stands in, with the field it reaches and the index in its column. */
function column(id: Node, info: Definition, parents: WeakMap<Node, Node>) {
  const field = parents.get(id) as ESTree.Node | undefined;
  if (
    field?.type !== 'MemberExpression' ||
    (field.object as unknown) !== id ||
    field.computed ||
    field.optional ||
    field.property.type !== 'Identifier'
  )
    return;
  const name = field.property.name;
  const user = parents.get(field as unknown as Node) as ESTree.Node | undefined;
  if (info.fields?.has(name)) {
    // A value that is called, or deleted, is no plain read or write of its column.
    if (user?.type === 'CallExpression' && (user.callee as unknown) === field) return;
    if (user?.type === 'UnaryExpression' && user.operator === 'delete') return;
    if (user?.type === 'TaggedTemplateExpression') return;
    return { node: field as ESTree.Node, field: name, at: (row: string) => row };
  }
  const size = info.tuples?.get(name);
  if (
    !size ||
    user?.type !== 'MemberExpression' ||
    (user.object as unknown) !== field ||
    user.computed ||
    user.optional ||
    user.property.type !== 'Identifier'
  )
    return;
  // A tuple's column holds a row's elements one after the other.
  const element = (node: ESTree.Node, index: number) => ({
    node,
    field: name,
    at: (row: string) => (index ? `${row} * ${size} + ${index}` : `${row} * ${size}`),
  });
  const named = /^\$(\d+)$/.exec(user.property.name);
  if (named) {
    const index = Number(named[1]);
    const taker = parents.get(user as unknown as Node) as ESTree.Node | undefined;
    if (index >= size || size > 16) return;
    if (taker?.type === 'CallExpression' && (taker.callee as unknown) === user) return;
    if (taker?.type === 'UnaryExpression' && taker.operator === 'delete') return;
    return element(user, index);
  }
  const call = parents.get(user as unknown as Node) as ESTree.Node | undefined;
  if (
    user.property.name !== 'at' ||
    call?.type !== 'CallExpression' ||
    (call.callee as unknown) !== user ||
    call.optional ||
    call.arguments.length !== 1
  )
    return;
  const [index] = call.arguments;
  if (
    index.type !== 'Literal' ||
    typeof index.value !== 'number' ||
    !Number.isInteger(index.value) ||
    index.value < 0 ||
    index.value >= size
  )
    return;
  return element(call, index.value);
}

/**
 * Writes each kernel after its callback. This runs once every other change to the module is in,
 * and reads the body from a copy that has them, so the kernel names what the callback names.
 */
export function writeKernels(output: MagicString, kernels: Kernel[], prefix: string) {
  if (!kernels.length) return;
  const copy = output.clone();
  for (const { edits } of kernels)
    for (const { node, text } of edits) copy.overwrite(node.start, node.end, text);
  for (const kernel of kernels) {
    const { body } = kernel.callback;
    const work = copy.slice(body.start, body.end);
    const step = body.type === 'BlockStatement' ? work : `{ (${work}); }`;
    const hoists = [...kernel.columns].map(
      ([name, { record, field }]) => `${name} = ${kernel.records[record]}.${field}`
    );
    const value = `(${[...kernel.records, `${prefix}from`, `${prefix}to`].join(', ')}) => {
  ${hoists.length ? `const ${hoists.join(', ')};` : ''}
  ${prefix}rows: for (let ${prefix}row = ${prefix}from; ${prefix}row < ${prefix}to; ${prefix}row++) ${step}
}`;
    output.appendRight(kernel.callback.end, `, ${kernel.lift ? kernel.lift(value) : value}`);
  }
}
