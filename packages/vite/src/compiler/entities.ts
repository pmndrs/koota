import type { Reference, Variable } from 'eslint-scope';
import type { Node } from 'estree';
import type { ESTree } from 'vite';
import type { Compilation, Definition, Run, Slots } from './types.ts';
import { destructuresScalars, readPosition } from './uses.ts';
import { walkSlots } from './views.ts';

type Parents = WeakMap<Node, Node>;

/** A nested block can shadow the callback's cursor at the point of the read. */
function visible(variable: Variable, at: Reference) {
  for (let scope: Reference['from'] | null = at.from; scope; scope = scope.upper) {
    const found = scope.set.get(variable.name);
    if (found) return found === variable;
  }
  return false;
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
 * Makes each read by entity of a trait of the walk a read of the callback's own record, where
 * the callback asks its own entity. In a walk by rows the callback has no records, so it is
 * given one for each trait under the prefix, and nothing changes unless every trait is read.
 * Says whether the body changed.
 */
function cursorReads(
  { module, emit, projected }: Compilation,
  callback: Run,
  { records, entity }: Slots,
  prefix?: string
) {
  const { known, variables, parents } = module;
  const table = [...records.keys()].some((info) => info.table);
  const owner = entity?.type === 'Identifier' ? variables.get(entity) : undefined;
  const replacements = new Map<Node, string>();
  const calls: Node[] = [];
  const used = new Set<Definition>();
  const fn = callback as unknown as Node;
  if (owner && !owner.references.some((ref) => ref.isWrite())) {
    for (const ref of owner.references) {
      if (
        ref.identifier.type !== 'Identifier' ||
        ref.from.variableScope.block !== fn ||
        ref.identifier.range![0] < callback.body!.start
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
      const slot = records.get(info);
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
    if (entity?.type !== 'Identifier' || !table || used.size !== records.size) return false;
    const params = [...records.keys()]
      .map((_, index) => prefix + index)
      .concat(entity.name)
      .join(', ');
    emit.output.overwrite(
      entity.start,
      entity.end,
      entity.start === callback.start ? '(' + params + ')' : params
    );
  }
  for (const call of calls) projected.add(call);
  for (const [node, name] of replacements)
    emit.output.overwrite(node.range![0], node.range![1], name);
  return replacements.size > 0;
}

/** Reads a walk's own records where its callback asks its entity for them. */
export function readOwnRecords(c: Compilation, callback: Run, slots: Slots) {
  cursorReads(c, callback, slots);
}

/**
 * Makes a forEach of a query written in place an each, where every trait of the query is read
 * by entity in the callback and so can be read off a record instead. The query is then handed
 * the entity, and the index when the callback takes one, which the note tells it.
 */
export function convertForEach(
  c: Compilation,
  call: ESTree.CallExpression,
  callback: ESTree.Expression | ESTree.SpreadElement,
  source: ESTree.CallExpression
) {
  if (
    callback.type !== 'ArrowFunctionExpression' ||
    callback.params.length > 2 ||
    !callback.params.every((param) => param.type === 'Identifier')
  )
    return;
  const slots = walkSlots(c, callback, source.arguments, true);
  if (!slots || !cursorReads(c, callback, slots, c.emit.prefix + 'Row')) return;
  c.converted.set(source, callback.params.length === 2);
  const { property } = call.callee as ESTree.MemberExpression;
  c.emit.output.overwrite(property.start, property.end, 'each');
}

/** What the code uses of a record, and the last node that a read of just that can replace. */
type Read = { node: Node; pick?: string | string[]; element?: number; optional: boolean };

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
function inspectGet(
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

/**
 * A relation and its one target, where the target is a name or a field. Such a target runs no
 * code of its own, so a function can be handed it ahead of what the pair is for.
 */
function pairOf({ module }: Compilation, node: ESTree.Argument) {
  if (
    node.type !== 'CallExpression' ||
    node.optional ||
    node.callee.type !== 'Identifier' ||
    module.known(node.callee)?.kind !== 'relation' ||
    node.arguments.length !== 1
  )
    return;
  const [target] = node.arguments;
  if (reference(target)) return { relation: node.callee, target };
}

function reference(node: ESTree.Node): boolean {
  if (node.type === 'MemberExpression')
    return !node.computed && !node.optional && reference(node.object);
  return node.type === 'Identifier' || node.type === 'ThisExpression';
}

/** Reads of a world have a way of their own, so a reader would only be in between. */
function isWorld({ module }: Compilation, node: ESTree.Expression) {
  const variable = module.variables.get(node);
  return !!variable && (module.worlds.has(variable) || variable.name === 'world');
}

function chained(node: ESTree.Node): boolean {
  if (node.type === 'MemberExpression') return node.optional || chained(node.object);
  return node.type === 'CallExpression' && (node.optional || chained(node.callee));
}

/**
 * Reads a record of any entity through a function made for the trait or the relation and for what
 * the code uses of the record. The receiver can be anything with a get, which that function finds
 * out when it runs.
 */
export function readEntity(c: Compilation, call: ESTree.CallExpression) {
  const { module, emit, projected } = c;
  const { known, parents, variables, late, readyAt } = module;
  const { output, prefix } = emit;
  const { callee, arguments: args } = call;
  if (
    projected.has(call as unknown as Node) ||
    call.optional ||
    args.length !== 1 ||
    callee.type !== 'MemberExpression' ||
    callee.computed ||
    callee.property.type !== 'Identifier' ||
    callee.property.name !== 'get' ||
    callee.object.type === 'Super' ||
    isWorld(c, callee.object) ||
    // A chain that starts in the receiver decides whether get is called at all.
    (callee.object as { type: string }).type === 'ChainExpression' ||
    chained(callee.object)
  )
    return;
  const pair = pairOf(c, args[0]);
  const trait = emit.text(pair?.relation ?? args[0]);
  const info = pair ? known(pair.relation)?.store : known(args[0]);
  if (info?.kind !== 'trait' || info.tag || late.has(trait)) return;
  // A ?. that skips the call skips the target too, and reading a field of nothing would throw.
  if (pair && callee.optional && pair.target.type === 'MemberExpression') return;
  if (module.runsEarly(call as unknown as Node)) return;
  const use = inspectGet(call as unknown as Node, info, parents, variables);
  const node = use?.node as unknown as ESTree.Node | undefined;
  // A parenthesized part starts later than the read around it.
  if (!use || !node || node.start !== call.start || callee.object.start !== call.start) return;
  const pick = [use.pick, use.element].flatMap((part) =>
    part === undefined ? [] : [', ' + JSON.stringify(part)]
  );
  // The reader falls back to the code as it is written here. Its parameters carry the prefix,
  // so they hide no trait or relation of the module.
  const [entity, target] = [`${prefix}Entity`, `${prefix}Target`];
  const [before, after] = pair
    ? [
        output.original.slice(callee.object.end, pair.target.start),
        output.original.slice(pair.target.end, node.end),
      ]
    : [output.original.slice(callee.object.end, node.end), ''];
  const written = pair
    ? `(${entity}, ${target}) => ${entity}${before}${target}${after}`
    : `(${entity}) => ${entity}${before}`;
  const reader = emit.lift(
    readyAt.get(trait) ?? module.start,
    `${emit.helper('$compiler')}.${pair ? 'createPairReader' : 'createEntityReader'}(${trait}, ${written}, ${use.optional}${pick.join('')})`
  );
  output.appendLeft(call.start, reader + '(');
  if (pair) {
    output.overwrite(callee.object.end, pair.target.start, ', ');
    output.overwrite(pair.target.end, node.end, ')');
  } else output.overwrite(callee.object.end, node.end, ')');
}

/**
 * Compiles entity.add(Rel(target)), entity.remove(Rel('*')), entity.remove(Rel(target)), and
 * entity.targetFor(Rel) for known relations into per-callsite functions.
 */
export function compileRelationOp(c: Compilation, call: ESTree.CallExpression) {
  const { module, emit } = c;
  const { known, late, readyAt } = module;
  const { output, prefix } = emit;
  const { callee, arguments: args } = call;
  if (
    call.optional ||
    args.length !== 1 ||
    callee.type !== 'MemberExpression' ||
    callee.computed ||
    callee.property.type !== 'Identifier' ||
    callee.object.type === 'Super' ||
    isWorld(c, callee.object) ||
    (callee.object as { type: string }).type === 'ChainExpression' ||
    chained(callee.object)
  )
    return;
  const op = callee.property.name;
  const arg = args[0];
  if (op === 'targetFor') {
    if (arg.type !== 'Identifier' || known(arg)?.kind !== 'relation') return;
    const rel = arg.name;
    if (late.has(rel)) return;
    const early = module.runsEarly(call as unknown as Node);
    if (early && readyAt.has(rel)) return;
    const entityVar = `${prefix}Entity`;
    const written = `(${entityVar}) => ${entityVar}.targetFor(${rel})`;
    const fn = emit.lift(
      readyAt.get(rel) ?? module.start,
      `${emit.helper('$compiler')}.createTargetReader(${rel}, ${written})`,
      undefined,
      early
    );
    output.appendLeft(call.start, fn + '(');
    output.overwrite(callee.object.end, call.end, ')');
    return;
  }
  if (op !== 'add' && op !== 'remove') return;
  if (
    arg.type !== 'CallExpression' ||
    arg.optional ||
    arg.callee.type !== 'Identifier' ||
    known(arg.callee)?.kind !== 'relation' ||
    arg.arguments.length !== 1
  )
    return;
  const rel = arg.callee.name;
  if (late.has(rel)) return;
  const early = module.runsEarly(call as unknown as Node);
  if (early && readyAt.has(rel)) return;
  const target = arg.arguments[0];
  if (op === 'remove' && target.type === 'Literal' && target.value === '*') {
    const entityVar = `${prefix}Entity`;
    const written = `(${entityVar}) => ${entityVar}.remove(${rel}('*'))`;
    const fn = emit.lift(
      readyAt.get(rel) ?? module.start,
      `${emit.helper('$compiler')}.createPairRemover(${rel}, ${written})`,
      undefined,
      early
    );
    output.appendLeft(call.start, fn + '(');
    output.overwrite(callee.object.end, call.end, ')');
    return;
  }
  if (!reference(target)) return;
  const [entityVar, targetVar] = [`${prefix}Entity`, `${prefix}Target`];
  const helperName = op === 'add' ? 'createPairAdder' : 'createPairTargetRemover';
  const written = `(${entityVar}, ${targetVar}) => ${entityVar}.${op}(${rel}(${targetVar}))`;
  const fn = emit.lift(
    readyAt.get(rel) ?? module.start,
    `${emit.helper('$compiler')}.${helperName}(${rel}, ${written})`,
    undefined,
    early
  );
  output.appendLeft(call.start, fn + '(');
  output.overwrite(callee.object.end, target.start, ', ');
  output.overwrite(target.end, call.end, ')');
}
