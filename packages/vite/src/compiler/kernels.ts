import type { Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import type { Definition } from './definitions.ts';
import { destructuresScalars, readPosition } from './projection.ts';

/** A walk's callback that can also be written as a loop over columns. */
export type Kernel = {
  callback: ESTree.ArrowFunctionExpression;
  /**
   * What the kernel takes in each place: a table's columns or its entities under a name, or what
   * the callback takes.
   */
  takes: (string | ESTree.Node)[];
  /**
   * The columns read or written, by name, each with the place of its record, its field and how
   * many elements a row has in it.
   */
  columns: Map<string, { place: number; field: string; size: number | string }>;
  /**
   * The fields whose default is not written out, by the name their length goes by. The trait
   * knows the length once it is made. The kernel stands only while each is a tuple that reaches
   * the last element read, or a value where the code reads one.
   */
  lengths: Map<string, { term: ESTree.Node; field: string; last: number }>;
  /**
   * What a callback takes out in its parameters, read at the top of each row as the callback
   * reads it at each call: a value of a record, the entity, or the fields of a trait of the world.
   */
  taken: (string | { pattern: ESTree.Node; from: string })[];
  /** What stands in the body where a column takes its place. */
  edits: { node: ESTree.Node; text: string }[];
  /** The running totals the body adds to, each of which the kernel keeps in a local of its own. */
  totals: Map<Variable, string>;
  /** Whether the query filters its rows, which the kernel then takes as words of marks. */
  marked: boolean;
  /** The traits the callback asks its own entity for, each by the name its marks go by. */
  tests: Map<Definition, { trait: ESTree.Node; name: string }>;
  /** Makes the kernel once, where the callback itself is made once. */
  lift?: (value: string) => string;
  /** The source that asks a trait for the length of a field, which the trait knows once made. */
  length?: (term: ESTree.Node, field: string) => string;
};

type Scope = {
  parents: WeakMap<Node, Node>;
  variables: WeakMap<object, Variable>;
  prefix: string;
  /** The reads by entity that the plugin wrote as reads of the callback's own record. */
  projected: WeakSet<Node>;
};

/**
 * Reads a callback for a kernel, which is the same work written as a loop over the rows of one
 * table, against the columns that tables() hands out. The engine runs the kernel when the walk is
 * of whole columns nobody observes and the callback otherwise, so both have to do the same.
 *
 * That holds when every term is a trait whose schema is written out, or a trait of the world, and
 * the callback only reaches a record for its fields: a value by its name, and an element of a
 * tuple by $0 or by at with a written index. A tuple can be kept under a name and its elements
 * taken out into names of their own. A record the callback hands on, keeps under another name or
 * reads inside a nested function has no column to stand in for it, and the walk is then left as
 * written. A trait of the world is handed to the kernel as it is to the callback.
 *
 * Self is the entity at the row, which the kernel takes from the entities of the table. A value
 * the callback reads by entity.get from a trait of the walk is the same value in its column. When
 * the callback asks entity.has for a trait, the answer is a mark at the row. Marks cannot go
 * stale in between, since what a callback adds and removes waits until the walk is over.
 *
 * A tag, a state or a machine among the terms only filters. Which rows pass is then for the engine
 * to say, which hands the kernel their marks.
 */
export function readKernel(
  callback: ESTree.Node,
  terms: ESTree.Argument[],
  known: (term: ESTree.Node) => Definition | undefined,
  /** How many arguments a trait of the world takes, and nothing for any other term. */
  world: (term: ESTree.Argument) => number | undefined,
  /** Whether a term of the query filters its rows. */
  marked: boolean,
  scope: Scope
): Kernel | undefined {
  // A body that is one expression ends where other rewrites write, so it has no text of its own
  // to copy. It is left to the callback.
  if (callback.type !== 'ArrowFunctionExpression' || callback.async) return;
  if (callback.body.type !== 'BlockStatement') return;
  const { parents, variables, prefix, projected } = scope;
  const places: ({ info: Definition; term: ESTree.Node } | 'self' | undefined)[] = [];
  /** The place of each trait of the walk, which a read by entity looks its trait up in. */
  const held = new Map<Definition, number>();
  for (const term of terms) {
    const info = known(term);
    if (!info) {
      const count = world(term);
      if (count === undefined) return;
      for (let i = 0; i < count; i++) places.push(undefined);
    } else if (info.kind === 'Self') places.push('self');
    else if (info.kind === 'machine') continue;
    else if (info.kind !== 'trait') return;
    else if (info.tag === false && info.keys) {
      if (held.has(info)) return;
      held.set(info, places.length);
      places.push({ info, term });
    } else if (!info.tag) return;
  }
  if (!held.size || callback.params.length > places.length) return;

  const kernel: Kernel = {
    callback,
    takes: [],
    columns: new Map(),
    lengths: new Map(),
    taken: [],
    edits: [],
    totals: new Map(),
    marked,
    tests: new Map(),
  };
  const row = `${prefix}row`;
  /** The ways to read the record in a place as its columns. */
  const record = (place: number, { info, term }: { info: Definition; term: ESTree.Node }) => {
    const column = (field: string, size: number | string = 1) => {
      const name = `${prefix}c${place}_${field}`;
      kernel.columns.set(name, { place, field, size });
      return name;
    };
    /** Notes a use of a field the plugin could not read: an element of it, or -1 for a value. */
    const settle = (field: string, last: number) => {
      const name = `${prefix}n${place}_${field}`;
      const length = kernel.lengths.get(name);
      // A field is one or the other for every use.
      if (length && length.last < 0 !== last < 0) return;
      kernel.lengths.set(name, { term, field, last: Math.max(last, length?.last ?? last) });
      return name;
    };
    const open = (field: string) => info.typed?.has(field) || info.open?.has(field);
    /** A value of a row, where the field is one. */
    const value = (field: string) => {
      if (!info.fields?.has(field) && !(open(field) && settle(field, -1))) return;
      return `${column(field)}[${row}]`;
    };
    /** The length of a tuple field as the kernel writes it, where the field is one. */
    const tupled = (field: string) => info.tuples?.get(field) ?? (open(field) ? Infinity : 0);
    /** An element of a row's tuple, whose column holds a row's elements one after the other. */
    const item = (field: string, index: number) => {
      const size = info.tuples?.get(field) ?? settle(field, index);
      if (size === undefined) return;
      return `${column(field, size)}[${index ? `${row} * ${size} + ${index}` : `${row} * ${size}`}]`;
    };
    // Every use of a tuple, under the name the callback keeps it by or as the field itself.
    const tuple = (node: Node, field: string): boolean => {
      const found = element(node, tupled(field), parents);
      if (!found) return false;
      if ('index' in found) {
        const text = item(field, found.index);
        if (text) kernel.edits.push({ node: found.node, text });
        return !!text;
      }
      if ('names' in found) {
        const reads = found.names.map(([name, index]) => [name, item(field, index)]);
        if (reads.some(([, text]) => !text)) return false;
        const text = reads.map(([name, text]) => `${name} = ${text}`).join(', ');
        kernel.edits.push({ node: found.node, text });
        return true;
      }
      // The name stands for nothing once each of its uses reads the column.
      kernel.edits.push({ node: node as ESTree.Node, text: '0' });
      return named(found.name, field);
    };
    const named = (name: Node, field: string): boolean => {
      const variable = variables.get(name);
      if (!variable) return false;
      for (const ref of variable.references) {
        if (ref.identifier === name) continue;
        if (ref.isWrite() || ref.from.variableScope.block !== (callback as unknown as Node))
          return false;
        if (!tuple(ref.identifier as Node, field)) return false;
      }
      return true;
    };
    /** What entity.get hands back, read for a value, for values by name or for an element. */
    const got = (call: Node): boolean => {
      const user = parents.get(call) as ESTree.Node | undefined;
      if (user?.type === 'VariableDeclarator') {
        if (!destructuresScalars(user.id as Node, info) || user.id.type !== 'ObjectPattern')
          return false;
        const reads: string[] = [];
        for (const property of user.id.properties) {
          if (property.type !== 'Property' || property.key.type !== 'Identifier') return false;
          if (property.value.type !== 'Identifier') return false;
          reads.push(`${property.value.name} = ${value(property.key.name)}`);
        }
        kernel.edits.push({ node: user, text: reads.join(', ') });
        return true;
      }
      if (
        user?.type !== 'MemberExpression' ||
        (user.object as unknown) !== call ||
        user.computed ||
        user.optional ||
        user.property.type !== 'Identifier'
      )
        return false;
      const name = user.property.name;
      const size = info.tuples?.get(name);
      if (size === undefined) {
        const text = readPosition(user as unknown as Node, parents) && value(name);
        if (text) kernel.edits.push({ node: user, text });
        return !!text;
      }
      const index = parents.get(user as unknown as Node) as ESTree.Node | undefined;
      if (
        index?.type !== 'MemberExpression' ||
        (index.object as unknown) !== user ||
        !index.computed ||
        index.optional ||
        index.property.type !== 'Literal' ||
        typeof index.property.value !== 'number' ||
        !Number.isInteger(index.property.value) ||
        index.property.value < 0 ||
        index.property.value >= size ||
        !readPosition(index as unknown as Node, parents)
      )
        return false;
      kernel.edits.push({ node: index, text: item(name, index.property.value)! });
      return true;
    };
    return { value, tupled, tuple, named, got };
  };

  for (let place = 0; place < places.length; place++) {
    const param = callback.params[place];
    const at = places[place];
    if (!at) {
      // Nothing can follow a parameter that gathers the rest, so it never meets a kernel.
      if (param?.type === 'RestElement') return;
      if (param?.type === 'Identifier') kernel.takes.push(param);
      else if (param && param.type !== 'ObjectPattern' && param.type !== 'ArrayPattern') return;
      else {
        kernel.takes.push(`${prefix}p${place}`);
        if (param) kernel.taken.push({ pattern: param, from: `${prefix}p${place}` });
      }
      continue;
    }
    kernel.takes.push(`${prefix}p${place}`);
    if (!param) continue;
    if (at === 'self') {
      if (param.type !== 'Identifier') return;
      // The entity is read at a row only where the body still names it.
      const uses = variables.get(param)?.references ?? [];
      const fixed = !uses.some((ref) => ref.isWrite());
      let read = 0;
      for (const ref of uses) {
        const callee = parents.get(ref.identifier as Node) as ESTree.Node | undefined;
        if (
          callee?.type !== 'MemberExpression' ||
          (callee.object as unknown) !== ref.identifier ||
          callee.computed ||
          callee.optional ||
          callee.property.type !== 'Identifier' ||
          (callee.property.name !== 'get' && callee.property.name !== 'has')
        )
          continue;
        const call = parents.get(callee as unknown as Node) as ESTree.Node | undefined;
        if (callee.property.name === 'has') {
          if (call?.type !== 'CallExpression' || (call.callee as unknown) !== callee) continue;
          const [trait] = call.arguments;
          const info = call.arguments.length === 1 ? known(trait) : undefined;
          if (!fixed || call.optional || (info?.kind !== 'trait' && info?.kind !== 'machine'))
            continue;
          const name = kernel.tests.get(info)?.name ?? `${prefix}h${kernel.tests.size}`;
          kernel.tests.set(info, { trait, name });
          const text = `((${name}[${row} >>> 5] >>> ${row} & 1) === 1)`;
          kernel.edits.push({ node: call, text });
          read++;
          continue;
        }
        // The plugin reads such a value off the callback's cursor, which a kernel has none of.
        // Any other read by entity is a call the kernel makes as the callback does.
        if (call?.type !== 'CallExpression' || !projected.has(call as unknown as Node)) continue;
        const info = known(call.arguments[0]);
        const index = info && held.get(info);
        if (index === undefined) return;
        const source = places[index] as { info: Definition; term: ESTree.Node };
        if (!record(index, source).got(call as unknown as Node)) return;
        read++;
      }
      if (read < uses.length) kernel.taken.push(`${param.name} = ${prefix}p${place}[${row}]`);
      continue;
    }
    const { info } = at;
    const { value, tupled, tuple, named } = record(place, at);

    if (param.type === 'ObjectPattern') {
      for (const property of param.properties) {
        if (
          property.type !== 'Property' ||
          property.computed ||
          property.key.type !== 'Identifier' ||
          property.value.type !== 'Identifier'
        )
          return;
        const field = property.key.name;
        // A name whose every use is that of a tuple holds one. Any other holds a value.
        if (tupled(field) && named(property.value as Node, field)) continue;
        if (info.tuples?.has(field)) return;
        const text = value(field);
        if (!text) return;
        kernel.taken.push(`${property.value.name} = ${text}`);
      }
      continue;
    }
    if (param.type !== 'Identifier') return;
    const variable = variables.get(param);
    if (!variable) return;
    for (const ref of variable.references) {
      if (ref.from.variableScope.block !== (callback as unknown as Node)) return;
      const field = parents.get(ref.identifier as Node) as ESTree.Node | undefined;
      if (
        field?.type !== 'MemberExpression' ||
        (field.object as unknown) !== ref.identifier ||
        field.computed ||
        field.optional ||
        field.property.type !== 'Identifier'
      )
        return;
      const name = field.property.name;
      if (tupled(name) && tuple(field as unknown as Node, name)) continue;
      if (info.tuples?.has(name) || !plain(field, parents)) return;
      const text = value(name);
      if (!text) return;
      kernel.edits.push({ node: field, text });
    }
  }

  // A return ends one row. One that hands a value back, a var and a nested function are rare in a
  // walk and are left to the callback.
  let simple = true;
  const visit = (node: ESTree.Node) => {
    if (!simple) return;
    if (node !== callback && /Function|Class/.test(node.type)) simple = false;
    else if (node.type === 'VariableDeclaration' && node.kind === 'var') simple = false;
    else if (node.type === 'ThisExpression' || node.type === 'Super') simple = false;
    else if (node.type === 'ReturnStatement') {
      if (node.argument) simple = false;
      else kernel.edits.push({ node, text: `continue ${prefix}rows;` });
    }
    for (const key in node) {
      const child = (node as unknown as Record<string, unknown>)[key];
      if (!child || typeof child !== 'object') continue;
      for (const item of Array.isArray(child) ? child : [child])
        if (item && typeof (item as ESTree.Node).type === 'string') visit(item as ESTree.Node);
    }
  };
  visit(callback.body);
  return simple ? kernel : undefined;
}

/** Whether a value read off a record is a plain read or write of its column. */
function plain(field: ESTree.Node, parents: WeakMap<Node, Node>) {
  const user = parents.get(field as unknown as Node) as ESTree.Node | undefined;
  if (user?.type === 'CallExpression' && (user.callee as unknown) === field) return false;
  if (user?.type === 'UnaryExpression' && user.operator === 'delete') return false;
  return user?.type !== 'TaggedTemplateExpression';
}

/**
 * What the code does with a tuple at this node. It reads or writes one element, by $0 or by at
 * with a written index. It takes elements out into names of their own. Or it keeps the tuple
 * under a name in a const, whose uses are then read the same way.
 */
function element(
  tuple: Node,
  size: number,
  parents: WeakMap<Node, Node>
):
  | { node: ESTree.Node; index: number }
  | { node: ESTree.Node; names: [string, number][] }
  | { name: Node }
  | undefined {
  const user = parents.get(tuple) as ESTree.Node | undefined;
  if (user?.type === 'VariableDeclarator' && (user.init as unknown) === tuple) {
    const declaration = parents.get(user as unknown as Node) as ESTree.Node | undefined;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind === 'var') return;
    if (user.id.type === 'Identifier')
      return declaration.kind === 'const' ? { name: user.id as Node } : undefined;
    if (user.id.type !== 'ObjectPattern') return;
    const names: [string, number][] = [];
    for (const property of user.id.properties) {
      if (
        property.type !== 'Property' ||
        property.computed ||
        property.key.type !== 'Identifier' ||
        property.value.type !== 'Identifier'
      )
        return;
      const index = position(property.key.name, size);
      if (index === undefined) return;
      names.push([property.value.name, index]);
    }
    return { node: user as ESTree.Node, names };
  }
  if (
    user?.type !== 'MemberExpression' ||
    (user.object as unknown) !== tuple ||
    user.computed ||
    user.optional ||
    user.property.type !== 'Identifier'
  )
    return;
  const index = position(user.property.name, size);
  if (index !== undefined) return plain(user, parents) ? { node: user, index } : undefined;
  const call = parents.get(user as unknown as Node) as ESTree.Node | undefined;
  if (
    user.property.name !== 'at' ||
    call?.type !== 'CallExpression' ||
    (call.callee as unknown) !== user ||
    call.optional ||
    call.arguments.length !== 1
  )
    return;
  const [at] = call.arguments;
  if (
    at.type !== 'Literal' ||
    typeof at.value !== 'number' ||
    !Number.isInteger(at.value) ||
    at.value < 0 ||
    at.value >= size
  )
    return;
  return { node: call as ESTree.Node, index: at.value };
}

/**
 * The index a name such as $2 stands for. A tuple names up to sixteen elements, and one of a
 * length the plugin could not read is taken to reach the name.
 */
function position(name: string, size: number) {
  const match = /^\$(\d+)$/.exec(name);
  if (!match) return;
  const index = Number(match[1]);
  if (index < 16 && (size === Infinity || (size <= 16 && index < size))) return index;
}

/**
 * Writes each kernel after its callback. This runs once every other change to the module is in,
 * and reads the body from a copy that has them, so the kernel names what the callback names.
 */
export function writeKernels(
  output: MagicString,
  kernels: Kernel[],
  prefix: string,
  /** The running totals of the module, each with the field that holds it. */
  totals: Map<Variable, string>,
  parents: WeakMap<Node, Node>
) {
  if (!kernels.length) return;
  const copy = output.clone();
  for (const kernel of kernels) {
    for (const { node, text } of kernel.edits) copy.overwrite(node.start, node.end, text);
    // A total the body adds to stays in a local while the kernel runs. Nothing else can read it
    // meanwhile, since only walks written in its own function reach it and a kernel holds none.
    const { body } = kernel.callback;
    for (const [variable] of totals) {
      const uses = variable.references
        .map((ref) => ref.identifier as Node)
        .filter(({ range }) => range![0] >= body.start && range![1] <= body.end);
      // A name written short in an object has had its key put back, which is left as it is.
      if (!uses.length || uses.some((use) => parents.get(use)?.type === 'Property')) continue;
      const local = `${prefix}t${kernel.totals.size}`;
      kernel.totals.set(variable, local);
      for (const { range } of uses) copy.overwrite(range![0], range![1], local);
    }
  }
  for (const kernel of kernels) {
    const { body } = kernel.callback;
    const takes = kernel.takes.map((take) =>
      typeof take === 'string' ? take : copy.slice(take.start, take.end)
    );
    const hoists = [...kernel.columns].map(
      ([name, { place, field }]) => `${name} = ${takes[place]}.${field}`
    );
    // Every column of a table reaches its last row. Saying so before the loop lets V8 read and
    // write a row without checking each time that the column holds it.
    const reach = [...kernel.columns].map(([name, { size }]) =>
      size === 1 ? `${name}.length` : `${name}.length / ${size}`
    );
    let mark = 0;
    for (const { name } of kernel.tests.values()) hoists.push(`${name} = ${prefix}marks[${mark++}]`);
    // A tuple has to reach the last element read, and a value has length zero.
    const holds: string[] = [];
    for (const [name, { term, field, last }] of kernel.lengths) {
      const source = kernel.length!(term, field);
      if (last >= 0) hoists.push(`${name} = ${source}`);
      holds.push(last < 0 ? `${source} === 0` : `${source} > ${last}`);
    }
    const step = copy.slice(body.start, body.end);
    const row = `${prefix}row`;
    const taken = kernel.taken.map((take) =>
      typeof take === 'string'
        ? take
        : `${copy.slice(take.pattern.start, take.pattern.end)} = ${take.from}`
    );
    const each = taken.length ? `{ let ${taken.join(', ')}; ${step} }` : step;
    const p = prefix;
    const short = `throw new RangeError('koota: short column');`;
    // A row found by its mark is held against the shortest column in the loop as well, which tells
    // V8 the same. That test never fails. It leaves the loop with a break, since V8 repeats every
    // check and load on each row of a loop that holds a throw.
    const loop = kernel.marked
      ? `for (let ${p}w = 0; ${p}w < ${p}n; ${p}w += 2) {
    const ${p}base = ${p}words[${p}w];
    let ${p}word = ${p}words[${p}w + 1];
    ${p}rows: while (${p}word !== 0) {
      const ${row} = ${p}base + 31 - Math.clz32(${p}word & -${p}word);
      ${p}word &= ${p}word - 1;
      ${reach.length ? `if (${row} >= ${p}top) break;` : ''}
      ${each}
    }
  }`
      : `${p}rows: for (let ${row} = ${p}from; ${row} < ${p}to; ${row}++) ${each}`;
    const rows = kernel.marked ? ['words', 'n'] : ['from', 'to'];
    if (kernel.tests.size) rows.push('marks');
    const last = kernel.marked
      ? `${p}words[${p}n - 2] + 32 - Math.clz32(${p}words[${p}n - 1])`
      : `${p}to`;
    const top = `Math.min(${reach.join(', ')})`;
    // A total is written back however the loop ends, as a callback leaves it when it throws.
    const kept = [...kernel.totals].map(
      ([variable, local]) => [local, `${variable.name}.${totals.get(variable)}`] as const
    );
    const value = `(${[...takes, ...rows.map((name) => p + name)].join(', ')}) => {
  ${hoists.length ? `const ${hoists.join(', ')};` : ''}
  ${reach.length ? `const ${p}top = ${top};\n  if (${last} > ${p}top) ${short}` : ''}
  ${
    kept.length
      ? `let ${kept.map(([local, field]) => `${local} = ${field}`).join(', ')};
  try { ${loop} } finally { ${kept.map(([local, field]) => `${field} = ${local};`).join(' ')} }`
      : loop
  }
}`;
    const made = kernel.lift ? kernel.lift(value) : value;
    output.appendRight(
      kernel.callback.end,
      `, ${holds.length ? `${holds.join(' && ')} ? ${made} : undefined` : made}`
    );
  }
}
