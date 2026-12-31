import type { Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type { ESTree } from 'vite';
import type { Compilation, Definition, Host, Kernel, Module } from './types.ts';
import { destructuresScalars, method, readPosition } from './uses.ts';
import { siteQuery } from './queries.ts';
import { filters, recordTerms, viewOf } from './views.ts';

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
 * A tuple can also be copied whole, by read and by write. The engine makes each copy for the
 * length of the tuple, and the kernel calls it with the column and the row. A read that is given
 * nothing makes an array, and asking at each row costs more than the kernel saves. So what a read
 * is given has to be a name that holds one value for the whole walk, and the kernel is handed over
 * only when that value is not undefined.
 *
 * Self is the entity at the row, which the kernel takes from the entities of the table. A value
 * the callback reads by entity.get from a trait of the walk is the same value in its column. When
 * the callback asks entity.has for a trait, the answer is a mark at the row. Marks cannot go
 * stale in between, since what a callback adds and removes waits until the walk is over.
 *
 * A tag, a state or a machine among the terms only filters. Which rows pass is then for the engine
 * to say, which hands the kernel their marks, 32 rows to a word. A stretch of words whose rows all
 * pass is walked as a loop over its rows, which is what a tag kept in tables gives. Any other word
 * is walked a mark at a time.
 *
 * A record under R or Read cannot be written. A callback that writes one is left as written, since
 * a column takes the write that the record refuses.
 *
 * A command is spawn, add, remove or destroy, asked of the world or of the entity at the row. The
 * engine holds each back until the walk is over, so it is a call V8 never does in place, and a
 * loop that holds such a call repeats every check and load on each row. So where a row ends with
 * an if and one of its branches holds a command, the kernel leaves its loop over rows for that
 * branch and takes the loop up again at the next row. Every step keeps its order.
 */
function readKernel(
  c: Compilation,
  host: Host,
  callback: ESTree.Node,
  terms: ESTree.Argument[],
  /** Whether a term of the query filters its rows. */
  marked: boolean,
  /** What the names of the kernel start with. A walk inside another has names of its own. */
  prefix = c.emit.prefix
): Kernel | undefined {
  const { module, emit, projected } = c;
  // A body that is one expression ends where other rewrites write, so it has no text of its own
  // to copy. It is left to the callback.
  if (callback.type !== 'ArrowFunctionExpression' || callback.async) return;
  if (callback.body.type !== 'BlockStatement') return;
  const { known, parents, variables } = module;
  const { original } = emit.output;
  // A trait of the world takes a number of arguments, and any other term the plugin cannot read
  // takes none that it knows of.
  const world = (term: ESTree.Argument) =>
    term.type === 'CallExpression' && module.imports.name(term.callee) === 'Global'
      ? module.handed(term)
      : undefined;
  const places: ({ info: Definition; term: ESTree.Node } | 'self' | 'target' | undefined)[] = [];
  /** The place of each trait of the walk, which a read by entity looks its trait up in. */
  const held = new Map<Definition, number>();
  for (const term of terms) {
    const info = known(term);
    if (handsTarget(module, term)) places.push('target');
    else if (!info) {
      const count = world(term);
      if (count === undefined) return;
      for (let i = 0; i < count; i++) places.push(undefined);
    } else if (info.kind === 'Self') places.push('self');
    else if (info.kind === 'machine') continue;
    else if (info.kind !== 'trait') return;
    else if (info.tag === false && info.keys) {
      // A trait stored by entity id has no columns to hand over.
      if (held.has(info) || info.storage === 'sparse') return;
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
    copies: new Map(),
    given: new Set(),
    taken: [],
    edits: [],
    totals: new Map(),
    marked,
    tests: new Map(),
    nested: [],
    helper: (name) =>
      emit.lift(host.start, `${emit.helper('$compiler')}.${name}`, undefined, host.lazy),
  };
  const inside = prefix !== emit.prefix;
  const inner = inside || marked ? [] : readNested(c, host, callback);
  /** The callbacks whose code runs in the kernel. */
  const bodies = new Set<unknown>([callback, ...inner.map(({ callback }) => callback)]);
  const loops = new Map<unknown, Nested>(inner.map((walk) => [walk.callback, walk]));
  const row = `${prefix}row`;
  let self: Variable | undefined;
  /** The ways to read the record in a place as its columns. */
  const record = (place: number, { info, term }: { info: Definition; term: ESTree.Node }) => {
    const wrap = parents.get(term as unknown as Node) as ESTree.Node | undefined;
    /** Whether the query only reads the record. */
    const only =
      inside ||
      (wrap?.type === 'CallExpression' &&
        ['R', 'Read'].includes(module.imports.name(wrap.callee) ?? ''));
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
      if ('whole' in found) {
        const { call, whole, given } = found;
        if (whole === 'write' && only) return false;
        if (whole === 'read' && !settled(module, given as Node, callback as unknown as Node))
          return false;
        // The copy takes the place of the call up to its argument, which stays as it is written.
        if (given && !/^\s*\(\s*$/.test(original.slice(call.callee.end, given.start))) return false;
        const size = info.tuples?.get(field) ?? settle(field, 0);
        if (size === undefined) return false;
        const name = `${prefix}${whole}${place}_${field}`;
        kernel.copies.set(name, { term, field, kind: whole });
        if (whole === 'read') kernel.given.add((given as ESTree.IdentifierReference).name);
        const text = `${name}(${column(field, size)}, ${row}`;
        kernel.edits.push(
          given
            ? { node: { start: call.start, end: given.start }, text: `${text}, ` }
            : { node: call, text: `${text})` }
        );
        return true;
      }
      if ('index' in found) {
        if (only && written(found.node, parents)) return false;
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
        if (ref.isWrite() || !bodies.has(ref.from.variableScope.block)) return false;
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
    return { value, tupled, tuple, named, got, only };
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
    if (at === 'target') {
      const pages = `${prefix}p${place}`;
      kernel.takes.push(`${pages}, ${pages}of`);
      if (!param) continue;
      if (param.type !== 'Identifier') return;
      kernel.taken.push(
        `${param.name} = ${kernel.helper('readHeldTarget')}(${pages}, ${pages}of[${row}])`
      );
      continue;
    }
    kernel.takes.push(`${prefix}p${place}`);
    if (!param) continue;
    if (at === 'self') {
      if (param.type !== 'Identifier') return;
      self = variables.get(param);
      // The entity is read at a row only where the body still names it.
      const uses = self?.references ?? [];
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
    const { value, tupled, tuple, named, only } = record(place, at);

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
      if (!bodies.has(ref.from.variableScope.block)) return;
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
      if (only && written(field, parents)) return;
      const text = value(name);
      if (!text) return;
      // A loop inside keeps a value of the outer row in a local, where nothing looks at the
      // column in between. A column that rounds what it stores has to round each step.
      const loop = loops.get(ref.from.variableScope.block);
      if (loop?.pure && !loop.traits.has(info) && !info.rounded?.has(name) && !info.open?.has(name)) {
        const local = `${prefix}l${place}_${name}`;
        const writes = written(field, parents) || !!loop.held.get(local)?.writes;
        loop.held.set(local, { text, writes });
        kernel.edits.push({ node: field, text: local });
      } else kernel.edits.push({ node: field, text });
    }
  }

  for (const { callback: body, statement, view, terms: inputs, held } of inner) {
    const p = `${prefix}i${kernel.nested.length}`;
    const found = readKernel(c, host, body, inputs, false, p);
    if (!found || found.tests.size || found.copies.size) return;
    if (!found.taken.every((take) => typeof take === 'string')) return;
    for (const [name, length] of found.lengths) kernel.lengths.set(name, length);
    // One trait has the columns to itself, as in the tables that tables() hands out.
    const columns = [...found.columns].map(
      ([name, { place, field }]) =>
        `${name} = ${p}table.columns${inputs.length > 1 ? `[${place}]` : ''}.${field}`
    );
    const taken = found.taken.length ? `let ${found.taken.join(', ')};` : '';
    const take = [...held].map(([local, { text }]) => `let ${local} = ${text}; `).join('');
    const give = [...held].map(([local, { text, writes }]) => (writes ? ` ${text} = ${local};` : ''));
    kernel.edits.push(
      {
        node: { start: statement.start, end: body.body!.start },
        text: `{ ${take}for (let ${p}i = 0; ${p}i < ${p}tables.length; ${p}i++) {
      const ${[`${p}table = ${p}tables[${p}i]`, `${p}to = ${p}table.count`, ...columns].join(', ')};
      ${shortColumn(found, `${p}to`)}
      ${p}rows: for (let ${p}row = 0; ${p}row < ${p}to; ${p}row++) { ${taken} `,
      },
      { node: { start: body.body!.end, end: statement.end }, text: ` } }${give.join('')} }` },
      ...found.edits
    );
    kernel.nested.push(view);
  }

  if (!inner.length) kernel.leaves = leaving(module, kernel, [host.world, self]);
  // A return ends one row. One that hands a value back, a var and a nested function are rare in a
  // walk and are left to the callback.
  const rare = contains(callback.body, (node) => {
    // The kernel of a walk inside has seen to its own.
    if (bodies.has(node)) return 'skip';
    if (/Function|Class|ThisExpression|Super/.test(node.type)) return true;
    if (node.type === 'VariableDeclaration') return node.kind === 'var';
    if (node.type !== 'ReturnStatement') return false;
    if (!node.argument) kernel.edits.push({ node, text: `continue ${prefix}rows;` });
    return !!node.argument;
  });
  return rare ? undefined : kernel;
}

/** Whether a term hands the callback the one target of each row and nothing with it. */
function handsTarget({ known, constant }: Module, term: ESTree.Argument) {
  if (term.type !== 'CallExpression' || !constant(term)) return false;
  const info = known(term.callee);
  return info?.kind === 'relation' && !!info.store?.tag;
}

/**
 * Finds the record a body takes from another entity by a view's get, kept in a const and read by
 * its fields. A kernel takes the table of that view before its loop, so the body may call nothing
 * that could move a row or give another view, and may not get twice, since a view has one cursor
 * for every get.
 */
function findFollowed(module: Module, callback: ESTree.Node) {
  const { variables, parents, known } = module;
  if (callback.type !== 'ArrowFunctionExpression' || callback.body.type !== 'BlockStatement') return;
  for (const statement of callback.body.body) {
    if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const') continue;
    const [{ id, init }, next] = statement.declarations;
    if (next || id.type !== 'Identifier' || init?.type !== 'CallExpression' || init.optional)
      continue;
    const [entity] = init.arguments;
    if (method(init.callee) !== 'get' || init.arguments.length !== 1 || known(entity)) continue;
    if (entity.type === 'SpreadElement') continue;
    const { object: view } = init.callee as ESTree.MemberExpression;
    const reads: { node: ESTree.Node; field: string }[] = [];
    for (const { init: made, identifier } of variables.get(id)!.references) {
      if (made) continue;
      const node = parents.get(identifier as Node) as ESTree.Expression;
      const field = method(node);
      if (!field || !readPosition(node as unknown as Node, parents)) return;
      reads.push({ node, field });
    }
    if (!outlives(module, view, callback)) return;
    if (!quiet(module, callback, new Set([...callback.params, id]), init, view)) return;
    return { view, entity, statement, reads };
  }
}

/** Whether an expression names a value from outside a function that no code gives another. */
function outlives(module: Module, node: ESTree.Node, run: ESTree.Node): boolean {
  if (node.type === 'MemberExpression') return !!method(node) && outlives(module, node.object, run);
  const variable = node.type === 'Identifier' ? module.variables.get(node) : undefined;
  if (!variable || variable.references.some((ref) => ref.isWrite() && !ref.init)) return false;
  const block = variable.scope.block as unknown as ESTree.Node;
  return block.start < run.start || block.end > run.end;
}

/**
 * Whether a body only reads and writes fields of the records given and calls nothing but Math. One
 * call can be let through, with the view it is made on.
 */
function quiet(
  { variables }: Module,
  callback: ESTree.ArrowFunctionExpression,
  records: Set<unknown>,
  call?: ESTree.CallExpression,
  view?: ESTree.Node
) {
  const isMath = (node: ESTree.Node) =>
    node.type === 'MemberExpression' &&
    node.object.type === 'Identifier' &&
    node.object.name === 'Math' &&
    !variables.get(node.object);
  return !contains(callback.body!, (node) => {
    if (node === view) return 'skip';
    if (node.type === 'CallExpression') return node !== call && !isMath(node.callee);
    if (node.type === 'MemberExpression')
      return (
        node !== call?.callee &&
        !isMath(node) &&
        !records.has(variables.get(node.object)?.defs[0]?.name)
      );
    return /^(New|TaggedTemplate|Await|Yield|Import|Throw)/.test(node.type);
  });
}

/** A walk inside the rows of another. */
type Nested = {
  statement: ESTree.Node;
  callback: ESTree.ArrowFunctionExpression;
  /** Writes the view for the code around the outer walk. */
  view: () => string;
  terms: ESTree.Argument[];
  traits: Set<Definition | undefined>;
  /** Whether the body only reads and writes fields of rows and calls nothing but Math. */
  pure: boolean;
  /** The values of the outer row kept in locals, by name, each with its column. */
  held: Map<string, { text: string; writes: boolean }>;
};

/**
 * The walks a callback makes at each row, where each is a statement of its own over a query of
 * fixed terms that hands out records and leaves no row out. The query can be kept in a const.
 */
function readNested(c: Compilation, host: Host, callback: ESTree.ArrowFunctionExpression) {
  const { module } = c;
  const found: Nested[] = [];
  for (const statement of (callback.body as ESTree.BlockStatement).body) {
    const call = statement.type === 'ExpressionStatement' ? statement.expression : undefined;
    if (call?.type !== 'CallExpression' || call.optional || method(call.callee) !== 'each') continue;
    const [body] = call.arguments;
    if (call.arguments.length !== 1 || body.type !== 'ArrowFunctionExpression' || body.async)
      continue;
    if (body.body?.type !== 'BlockStatement') continue;
    const { object } = call.callee as ESTree.MemberExpression;
    const query = viewOf(c, host, object as ESTree.Expression);
    if (!query || method(query.callee) !== 'query' || !query.arguments.every(module.constant))
      continue;
    if (filters(c, host, query)) continue;
    const terms = recordTerms(c, query.arguments);
    const traits = new Set(terms.map((term) => module.known(term)));
    if (![...traits].every((info) => info?.keys?.size)) continue;
    const pure = quiet(module, body, new Set([...callback.params, ...body.params]));
    // A view kept ahead of the outer walk is there to hand over. Any other gets a place of its own.
    const kept = object.type === 'Identifier' && query.end < callback.start;
    if (!kept && !c.on.queries) continue;
    const view = () =>
      kept
        ? object.name
        : `${siteQuery(c, host, query.start, query.arguments.map(c.emit.text).join(', '))}(${host.world.name})`;
    found.push({ statement, callback: body, view, terms, traits, pure, held: new Map() });
  }
  return found;
}

/** Whether a test passes for a node or for one under it. A test can skip what is under a node. */
function contains(node: ESTree.Node, test: (node: ESTree.Node) => boolean | 'skip'): boolean {
  const found = test(node);
  if (found) return found !== 'skip';
  for (const key in node) {
    const child = (node as unknown as Record<string, unknown>)[key];
    if (!child || typeof child !== 'object') continue;
    for (const item of Array.isArray(child) ? child : [child])
      if (item && typeof (item as ESTree.Node).type === 'string' && contains(item, test)) return true;
  }
  return false;
}

/**
 * The branch that ends a row with a command, for a kernel to run outside its loop over rows. The
 * row's last statement has to be an if with a command in one branch only, or every row would
 * leave the loop. A return in the branch would have no loop to go on with.
 *
 * A name the row made is out of reach out there, so the branch is found with each one it reads.
 */
function leaving(
  { variables }: Module,
  { callback, takes, edits }: Kernel,
  owners: (Variable | undefined)[]
): Kernel['leaves'] {
  const last = (callback.body as ESTree.BlockStatement).body.at(-1);
  if (last?.type !== 'IfStatement') return;
  const commands = (branch: ESTree.Node) =>
    contains(branch, (node) => {
      if (node.type !== 'CallExpression' || node.optional) return false;
      const { callee } = node;
      if (!['spawn', 'add', 'remove', 'destroy'].includes(method(callee) ?? '')) return false;
      const owner = variables.get((callee as ESTree.MemberExpression).object);
      return !!owner && owners.includes(owner);
    });
  const first = commands(last.consequent);
  if (first === (!!last.alternate && commands(last.alternate))) return;
  const branch = first ? last.consequent : last.alternate!;
  if (contains(branch, (node) => node.type === 'ReturnStatement')) return;
  const within = (node: { start: number; end: number }, outer: { start: number; end: number }) =>
    node.start >= outer.start && node.end <= outer.end;
  const carried = new Map<Variable, [string, boolean]>();
  contains(branch, (node) => {
    const variable = node.type === 'Identifier' ? variables.get(node) : undefined;
    if (!variable || carried.has(variable)) return false;
    const scope = variable.scope.block as unknown as ESTree.Node;
    // The row made the name when its scope lies in the callback and reaches past the branch.
    if (!within(scope, callback) || within(scope, branch)) return false;
    // A name the kernel takes holds for the whole kernel, and one a column stands for is gone.
    if (takes.some((take) => typeof take !== 'string' && variables.get(take) === variable))
      return false;
    if (edits.some((edit) => within(node, edit.node))) return false;
    const [declared] = variable.defs;
    carried.set(variable, [
      variable.name,
      declared.type === 'Variable' && declared.parent.kind === 'const',
    ]);
    return false;
  });
  return { branch, carried: [...carried.values()] };
}

/** Whether a value read off a record is a plain read or write of its column. */
function plain(field: ESTree.Node, parents: WeakMap<Node, Node>) {
  const user = parents.get(field as unknown as Node) as ESTree.Node | undefined;
  if (user?.type === 'CallExpression' && (user.callee as unknown) === field) return false;
  if (user?.type === 'UnaryExpression' && user.operator === 'delete') return false;
  return user?.type !== 'TaggedTemplateExpression';
}

/** Whether the code writes the value at a node, by itself or as one of the values of a pattern. */
function written(node: ESTree.Node, parents: WeakMap<Node, Node>) {
  const user = parents.get(node as unknown as Node) as ESTree.Node | undefined;
  switch (user?.type) {
    case 'UpdateExpression':
    case 'ArrayPattern':
    case 'RestElement':
      return true;
    case 'AssignmentExpression':
    case 'AssignmentPattern':
    case 'ForInStatement':
    case 'ForOfStatement':
      return (user.left as unknown) === node;
    case 'Property':
      return parents.get(user as unknown as Node)?.type === 'ObjectPattern';
  }
  return false;
}

/**
 * Whether a name holds one value from before a function is made until the function is done with.
 * That is a const declared ahead of the function, in a block around it. A function written as a
 * declaration can be called before the code ahead of it has run, so none may sit in between.
 */
function settled({ variables, parents }: Module, name: Node, fn: Node) {
  const variable = name.type === 'Identifier' ? variables.get(name) : undefined;
  const [declared] = variable?.defs ?? [];
  if (variable?.defs.length !== 1 || declared.type !== 'Variable' || declared.parent.kind !== 'const')
    return false;
  // A case of a switch can be entered past the declaration.
  if (variable.scope.type === 'switch') return false;
  let from = fn;
  let node = parents.get(fn);
  for (; node && node !== variable.scope.block; node = parents.get(node)) {
    if (node.type === 'FunctionDeclaration') return false;
    if (node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') from = node;
  }
  return !!node && declared.parent.range![1] <= from.range![0];
}

/**
 * What the code does with a tuple at this node. It reads or writes one element, by $0 or by at
 * with a written index. It copies the whole tuple, by read or by write. It takes elements out
 * into names of their own. Or it keeps the tuple under a name in a const, whose uses are then
 * read the same way.
 */
function element(
  tuple: Node,
  size: number,
  parents: WeakMap<Node, Node>
):
  | { node: ESTree.Node; index: number }
  | { call: ESTree.CallExpression; whole: 'read' | 'copy' | 'write'; given?: ESTree.Node }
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
  if (call?.type !== 'CallExpression' || (call.callee as unknown) !== user || call.optional) return;
  const { name } = user.property;
  const [given] = call.arguments;
  if (name === 'read' && !given) return { call, whole: 'copy' };
  if (call.arguments.length !== 1 || given.type === 'SpreadElement') return;
  if (name === 'read' || name === 'write') return { call, whole: name, given };
  if (
    name !== 'at' ||
    given.type !== 'Literal' ||
    typeof given.value !== 'number' ||
    !Number.isInteger(given.value) ||
    given.value < 0 ||
    given.value >= size
  )
    return;
  return { node: call as ESTree.Node, index: given.value };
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
 * Gives a walk written with its callback a kernel as well, where the callback can be read for
 * one. The engine is handed both and runs the kernel on whole columns nobody observes.
 *
 * This runs once the walk's reads by entity are settled, which a kernel reads from its columns.
 * The kernel itself is written later, by writeKernels.
 */
export function walkColumns(
  c: Compilation,
  host: Host,
  call: ESTree.CallExpression,
  source: ESTree.CallExpression
) {
  const { emit } = c;
  const callee = call.callee as ESTree.MemberExpression;
  const [callback] = call.arguments;
  if (!/^\s*\.\s*each\s*\(\s*$/.test(emit.output.original.slice(callee.object.end, callback.start)))
    return;
  const terms = recordTerms(c, source.arguments);
  // A walk that hands over a target gains from a loop only where it reads that entity. The query
  // has to require the relation, which the terms of a select need not be.
  const targeted = terms.some((term) => handsTarget(c.module, term));
  const followed =
    targeted && method(source.callee) === 'query' ? findFollowed(c.module, callback) : undefined;
  if (targeted && !followed) return;
  const kernel = readKernel(c, host, callback, terms, filters(c, host, source));
  if (!kernel) return;
  const lift = (value: string) => emit.lift(host.start, value, undefined, host.lazy);
  kernel.ask = (question, term, ...rest) => {
    const given = [emit.text(term), ...rest.map((value) => JSON.stringify(value))];
    return lift(`${emit.helper('$compiler')}.${question}(${given.join(', ')})`);
  };
  const each = followed
    ? 'Followed'
    : kernel.nested.length
      ? 'Nested'
      : kernel.marked
        ? 'Marked'
        : 'Columns';
  emit.output.appendLeft(call.start, `${emit.helper('$compiler')}.each${each}(`);
  emit.output.overwrite(callee.object.end, callback.start, ', ');
  if (kernel.tests.size) {
    const traits = [...kernel.tests.values()].map(({ trait }) => emit.text(trait));
    emit.output.overwrite(callback.end, call.end, `, ${lift(`[${traits.join(', ')}]`)})`);
  }
  if (followed) {
    const { view, entity, statement, reads } = followed;
    const p = emit.prefix;
    const fields = [...new Set(reads.map(({ field }) => field))];
    // The view is found once, before there is a row to read it for, so the path to it may be missing.
    const from = emit.text(view).replaceAll('.', '?.');
    kernel.follows = { fields, given: `, ${from}, ${lift(JSON.stringify(fields))}` };
    kernel.edits.push(
      { node: { start: statement.start, end: entity.start }, text: `const ${p}key = (` },
      {
        node: { start: entity.end, end: statement.end },
        text: `), ${p}other = ${kernel.helper('readFollowedRow')}(${p}followed, ${p}key);
if (${p}other < 0) { ${p}miss = ${p}key; break ${p}held; }`,
      },
      ...reads.map(({ node, field }) => ({ node, text: `${p}f_${field}[${p}other]` }))
    );
  }
  for (const { node } of kernel.edits) c.projected.add(node as unknown as Node);
  c.kernels.push(kernel);
  return kernel;
}

/**
 * Every column of a table reaches its last row. Saying so before the loop lets V8 read and write
 * a row without checking each time that the column holds it.
 */
function shortColumn({ columns }: Kernel, last: string) {
  if (!columns.size) return '';
  const reach = [...columns].map(
    ([name, { size }]) => `${name}.length${size === 1 ? '' : ` / ${size}`}`
  );
  return `if (${last} > Math.min(${reach.join(', ')})) throw new RangeError('koota: short column');`;
}

/**
 * Writes each kernel after its callback. This runs once every other change to the module is in,
 * and reads the body from a copy that has them, so the kernel names what the callback names.
 */
export function writeKernels({ module, emit, kernels, totals }: Compilation) {
  if (!kernels.length) return;
  const { output, prefix } = emit;
  const { original } = output;
  const { parents } = module;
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
    let mark = 0;
    for (const { name } of kernel.tests.values()) hoists.push(`${name} = ${prefix}marks[${mark++}]`);
    // A tuple has to reach the last element read, and a value has length zero.
    const holds: string[] = [];
    for (const [name, { term, field, last }] of kernel.lengths) {
      const source = kernel.ask!('columnLength', term, field);
      if (last >= 0) hoists.push(`${name} = ${source}`);
      holds.push(last < 0 ? `${source} === 0` : `${source} > ${last}`);
    }
    for (const [name, { term, field, kind }] of kernel.copies)
      hoists.push(`${name} = ${kernel.ask!('createTupleCopy', term, field, kind)}`);
    for (const name of kernel.given) holds.push(`${name} !== void 0`);
    const p = prefix;
    const row = `${prefix}row`;
    // The branch a kernel leaves its rows for is cut out of the body. Text another rewrite put
    // right against the cut would land on the wrong side, and the body is then left whole.
    const { branch, carried = [] } = kernel.leaves ?? {};
    const cut =
      branch &&
      copy.slice(branch.start - 1, branch.start) === original[branch.start - 1] &&
      copy.slice(branch.end, branch.end + 1) === original[branch.end]
        ? branch
        : undefined;
    // What the branch reads of the row goes out with it under a name of the kernel's. In a walk
    // by marks a flag says the rows were left for the branch, since the last row of a word ends
    // them the same way.
    const out = cut ? carried.map((_, i) => `${p}k${i}`) : [];
    const carry = out.map((name, i) => `${name} = ${carried[i][0]}; `).join('');
    const leave = `{ ${carry}${kernel.marked ? `${p}out = true; ` : ''}break ${p}rows; }`;
    const step = cut
      ? copy.slice(body.start, cut.start) + leave + copy.slice(cut.end, body.end)
      : copy.slice(body.start, body.end);
    const handed = out
      .map((name, i) => `${carried[i][1] ? 'const' : 'let'} ${carried[i][0]} = ${name}; `)
      .join('');
    const left = cut && `{ ${handed}${copy.slice(cut.start, cut.end)} }`;
    const taken = kernel.taken.map((take) =>
      typeof take === 'string'
        ? take
        : `${copy.slice(take.pattern.start, take.pattern.end)} = ${take.from}`
    );
    const each = taken.length ? `{ let ${taken.join(', ')}; ${step} }` : step;
    // The rows of a word by their marks. The row is kept a whole number of 32 bits, which the
    // sum alone does not tell V8.
    const bits = (declare: string) => `${p}rows: while (${p}word !== 0) {
      ${declare}${row} = (${p}base + 31 - Math.clz32(${p}word & -${p}word)) | 0;
      ${p}word &= ${p}word - 1;
      ${each}
    }`;
    // A stretch of rows as a loop over them. A kernel that leaves its rows for a branch has a
    // loop around them, which runs the branch and goes back in at the next row.
    const span = (from: string, to: string) =>
      left
        ? `for (let ${row} = ${from}; ${row} < ${to}; ${row}++) {
    ${kernel.marked ? `let ${p}out = false;` : ''}
    ${p}rows: for (; ${row} < ${to}; ${row}++) ${each}
    if (${kernel.marked ? `${p}out` : `${row} < ${to}`}) ${left}
  }`
        : `${p}rows: for (let ${row} = ${from}; ${row} < ${to}; ${row}++) ${each}`;
    // Words whose rows all pass follow one another wherever a filter leaves a table whole, and
    // are taken together as one stretch. Going through marks costs the same however the rows
    // lie, and a loop over rows costs less where there is no gap to leave it at.
    const rounds = kernel.marked
      ? `for (let ${p}w = 0; ${p}w < ${p}n; ${p}w += 2) {
    const ${p}base = ${p}words[${p}w];
    let ${p}word = ${p}words[${p}w + 1];
    if (${p}word === -1) {
      let ${p}end = ${p}base + 32;
      while (${p}w + 2 < ${p}n && ${p}words[${p}w + 3] === -1 && ${p}words[${p}w + 2] === ${p}end) {
        ${p}w += 2;
        ${p}end += 32;
      }
      ${span(`${p}base`, `${p}end`)}
      continue;
    }
    ${
      left
        ? `while (${p}word !== 0) {
      let ${row} = 0, ${p}out = false;
      ${bits('')}
      if (${p}out) ${left}
    }`
        : bits('const ')
    }
  }`
      : span(`${p}from`, `${p}to`);
    const rest = out.length ? `let ${out.join(', ')};\n  ${rounds}` : rounds;
    // An entity that is not in the view it is read from ends the walk, as get does in development.
    const loop = kernel.follows
      ? `let ${p}miss;
  ${p}held: { ${rest} return; }
  throw ${kernel.helper('memberError')}(${p}miss);`
      : rest;
    const rows = kernel.marked ? ['words', 'n'] : ['from', 'to'];
    if (kernel.tests.size || kernel.nested.length || kernel.follows) rows.push('marks');
    if (kernel.nested.length) rows.push('inner');
    if (kernel.follows) rows.push('followed');
    kernel.nested.forEach((_, i) => hoists.push(`${p}i${i}tables = ${p}inner[${i}]`));
    for (const field of kernel.follows?.fields ?? [])
      hoists.push(`${p}f_${field} = ${p}followed.columns.${field}`);
    const last = kernel.marked
      ? `${p}words[${p}n - 2] + 32 - Math.clz32(${p}words[${p}n - 1])`
      : `${p}to`;
    // A total is written back however the loop ends, as a callback leaves it when it throws.
    const kept = [...kernel.totals].map(
      ([variable, local]) => [local, `${variable.name}.${totals.get(variable)}`] as const
    );
    const value = `(${[...takes, ...rows.map((name) => p + name)].join(', ')}) => {
  ${hoists.length ? `const ${hoists.join(', ')};` : ''}
  ${shortColumn(kernel, last)}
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
      `, ${holds.length ? `${holds.join(' && ')} ? ${made} : undefined` : made}${kernel.nested.length ? `, [${kernel.nested.map((view) => view()).join(', ')}]` : ''}${kernel.follows?.given ?? ''}`
    );
  }
}
