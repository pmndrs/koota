import type { Reference, Variable } from 'eslint-scope';
import type { Node, VariableDeclaration, VariableDeclarator } from 'estree';
import { walk } from 'estree-walker';
import type { $compiler } from '@koota/core';
import type { ESTree } from 'vite';
import { literalFields, passValues } from './spawns.ts';
import type { Compilation, Definition, Run, Slots } from './types.ts';
import { chained, destructuresScalars, method, readPosition } from './uses.ts';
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
  const table = [...records.keys()].some((info) => info.storage === 'table');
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
  // Taking undefined apart throws where the record is read.
  const declarator = outer(call, parents);
  const optional = !(
    declarator?.type === 'VariableDeclarator' &&
    (declarator.id.type !== 'Identifier' || readFirst(declarator, parents, variables))
  );
  return { node: call, pick: usedFields(call, info, parents, variables), optional };
}

/**
 * Whether the code goes on to read a field of the record in a variable, with nothing but reads
 * before it. A missing record throws there, so it can as well throw where it is asked for. V8 then
 * needs no object for the record, since it is never undefined.
 */
function readFirst(
  declarator: VariableDeclarator,
  parents: Parents,
  variables: WeakMap<object, Variable>
) {
  const declaration = parents.get(declarator) as VariableDeclaration;
  const block = parents.get(declaration);
  const body: Node[] = block?.type === 'BlockStatement' ? block.body : [];
  const { declarations } = declaration;
  let found: boolean | undefined;
  for (const next of [
    ...declarations.slice(declarations.indexOf(declarator) + 1),
    ...body.slice(body.indexOf(declaration) + 1),
  ]) {
    walk(next, {
      enter(node, parent) {
        if (
          node.type === 'Identifier' &&
          parent?.type === 'MemberExpression' &&
          parent.object === node &&
          !parent.optional &&
          variables.get(node) === variables.get(declarator.id)
        )
          found ??= true;
        else if (!evaluated.test(node.type)) found ??= false;
        if (found !== undefined) this.skip();
      },
      leave(node, parent, key) {
        // What follows a test may not run, and a call or a change can be noticed.
        if (
          key === 'test' ||
          (key === 'left' && parent?.type === 'LogicalExpression') ||
          node.type === 'AssignmentExpression' ||
          (node.type === 'UnaryExpression' && node.operator === 'delete') ||
          (node.type === 'CallExpression' &&
            method(node.callee as unknown as ESTree.Expression) !== 'get')
        )
          found ??= false;
      },
    });
    if (found !== undefined) return found;
  }
  return false;
}

/** The code whose parts run in the order they are written, or up to a test. */
const evaluated =
  /^(Identifier|Literal|Property|ObjectPattern|VariableDecl\w+|(Expression|Return|If)Statement|(Array|Assignment|Binary|Call|Conditional|Logical|Member|Object|Unary)Expression)$/;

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
 * A relation and its one target, where the target is a name, a field or the wildcard. Such a
 * target runs no code of its own, so a function can be handed it ahead of what the pair is for.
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
  if (reference(target) || (target.type === 'Literal' && target.value === '*'))
    return { relation: node.callee, target };
}

function reference(node: ESTree.Node): boolean {
  if (node.type === 'MemberExpression')
    return !node.computed && !node.optional && reference(node.object);
  return node.type === 'Identifier' || node.type === 'ThisExpression';
}

function isQuery(node: ESTree.Node) {
  return (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'query'
  );
}

/** What core has in place of a method, by the kind of term the method is given. */
const direct = {
  'get trait': 'createEntityReader',
  'get pair': 'createPairReader',
  'has entity': 'hasEntity',
  'has trait': 'createTraitCheck',
  'has pair': 'createPairCheck',
  'add pair': 'createPairAdder',
  'remove pair': 'createPairRemover',
  'targetFor relation': 'createTargetReader',
  'own trait': 'createWorldReader',
} satisfies Record<string, keyof typeof $compiler>;

type Form = { form: keyof typeof direct } & {
  [part in 'term' | 'entity' | 'target']?: ESTree.Argument;
};

/**
 * The form of a call, with the parts of it that are values. The term comes last, and an entity
 * ahead of it is the one a world is asked about. A world is also asked about an entity alone.
 */
function formOf(c: Compilation, method: string, args: ESTree.Argument[]): Form | undefined {
  const { known } = c.module;
  const last = args.at(-1);
  if (!last || args.length > 2) return;
  const pair = pairOf(c, last);
  const kind = pair ? 'pair' : (known(last)?.kind ?? 'entity');
  const form = `${method} ${kind}` as Form['form'];
  if (!Object.hasOwn(direct, form)) return;
  const entity = kind === 'entity' ? last : args.length === 2 ? args[0] : undefined;
  if (
    entity &&
    (/^(SpreadElement|SequenceExpression)$/.test(entity.type) ||
      known(entity.type === 'CallExpression' ? entity.callee : entity))
  )
    return;
  if (kind === 'entity') return args.length === 1 ? { form, entity } : undefined;
  return { form, term: pair?.relation ?? last, entity, target: pair?.target };
}

/**
 * Where the statements of the function around a node start, after its directives. A node among
 * the parameters has no such place, since a variable of the body is out of their reach.
 */
function firstStatement(node: Node, parents: Parents) {
  let inner = node;
  let parent = parents.get(node);
  while (parent && !/^(Function|ArrowFunction)/.test(parent.type)) {
    inner = parent;
    parent = parents.get(parent);
  }
  const body = (parent as ESTree.Function | undefined)?.body;
  if (body?.type !== 'BlockStatement' || (body as unknown) !== inner) return;
  return body.body.find((statement) => !('directive' in statement && statement.directive))?.start;
}

/** Whether a statement starts with a node and goes on after it. */
function opensStatement(node: Node, parents: Parents) {
  let parent = outer(node, parents);
  if (parent?.type === 'ExpressionStatement') return false;
  while (parent && parent.range![0] === node.range![0] && parent.type !== 'ExpressionStatement')
    parent = parents.get(parent);
  return parent?.type === 'ExpressionStatement' && parent.range![0] === node.range![0];
}

/** The receiver and the method of a call by name, where a function can take the receiver instead. */
function calledOn({ callee, optional, start }: ESTree.CallExpression) {
  if (
    optional ||
    callee.type !== 'MemberExpression' ||
    callee.computed ||
    callee.property.type !== 'Identifier' ||
    callee.object.type === 'Super' ||
    // A parenthesized receiver starts later than the call.
    callee.object.start !== start ||
    // A chain that starts in the receiver decides whether the call is made at all.
    (callee.object as { type: string }).type === 'ChainExpression' ||
    chained(callee.object)
  )
    return;
  return { receiver: callee.object, method: callee.property.name, optional: callee.optional };
}

/**
 * Asks an entity directly. A method finds out on each call what it was given, and here the code
 * shows it, so core has a function for each form that takes nothing but an entity. All that is
 * left to find out is whether there is an entity at hand. The check of that goes in front of the
 * call, which stays as it is written for anything else. There V8 can settle the check once, and
 * it takes none of the room V8 has for the functions a loop calls.
 *
 * A world that is asked about an entity, or about itself, passes the question on to that entity
 * while it has an entity of its own to give. A call about the entity of a row that the walk
 * answers is left to the walk.
 */
export function callDirectly(c: Compilation, call: ESTree.CallExpression) {
  const { module, emit, projected } = c;
  const { parents, variables } = module;
  const { output } = emit;
  const callee = calledOn(call);
  if (!callee || projected.has(call as unknown as Node)) return;
  const { receiver, method, optional } = callee;
  const found = formOf(c, method, call.arguments);
  // A view takes the same call for all its entities at once, which is not for these functions.
  if (!found || ((method === 'add' || method === 'remove') && isQuery(receiver))) return;
  const { form, term, entity, target } = found;
  const world = module.worlds.has(variables.get(receiver)!);
  // A trait or a relation shows that a call is Koota's. Without one the world has to be known.
  if (!term && !world) return;
  const name = term ? emit.text(term) : '';

  // A read ends where the code is done with the record, and any other form where the call does.
  let node = call as unknown as Node;
  const use: unknown[] = [];
  let held = false;
  if (method === 'get') {
    const info = target ? module.known(term!)?.store : module.known(term!);
    // A ?. that skips the call skips the rest too, and reading a field of nothing would throw.
    if (optional && (world || entity || target?.type === 'MemberExpression')) return;
    if (info?.kind !== 'trait' || info.tag) return;
    const read = inspectGet(node, info, parents, variables);
    // A parenthesized part starts later than the read around it.
    if (!read || read.node.range![0] !== call.start) return;
    node = read.node;
    use.push(read.optional, ...[read.pick, read.element].filter((part) => part !== undefined));
    // A read that is a statement by itself uses nothing, so it stays the call it is.
    held =
      world &&
      !entity &&
      !target &&
      !!info.held &&
      node === (call as unknown as Node) &&
      outer(node, parents)?.type !== 'ExpressionStatement';
  } else if (optional) return;

  const end = node.range![1];
  const written = (on: string, about: string | undefined, to: string) =>
    `${on}${optional ? '?.' : '.'}${method}(${[about, target ? `${name}(${to})` : name].filter(Boolean).join(', ')})${output.original.slice(call.end, end)}`;
  // The parameters carry the prefix, so they hide no trait or relation of the module.
  const [on, about, to] = ['On', 'Entity', 'Target'].map((part) => emit.prefix + part);
  const declare = (value: string) => emit.declare(module.readyAt([name]), value);
  const core = emit.helper('$compiler');
  const made = [name];
  // What follows a read is part of it, so a reader that finds nothing goes back to the code.
  if (method === 'get')
    made.push(
      `(${target ? `${on}, ${to}` : on}) => ${written(on, undefined, to)}`,
      ...use.map((part) => JSON.stringify(part))
    );
  const ask = declare(
    `${core}.${direct[held ? 'own trait' : form]}${term ? `(${made.join(', ')})` : ''}`
  );
  const own = term && (entity || world) ? `${core}.$entity` : '';
  const check = (on: string, about: string | undefined, to: string | undefined) => {
    if (!term) return `typeof ${about} === 'number' ? ${ask}(${on}, ${about}) : `;
    const self = own ? `${on}[${own}]` : on;
    const given = [about ?? self, to].filter(Boolean).join(', ');
    const tests = [about, self].filter(Boolean).map((value) => `typeof ${value} === 'number'`);
    return `${tests.join(' && ')} ? ${ask}(${given}) : `;
  };

  // A world holds such a record by reference and keeps what it last read of it, which stands while
  // the version it was read at does. The code takes it from there, and calls only when it does not
  // stand. What keeps it is found once where the function has a variable for it, since a variable
  // of the module costs more than the read. Where to find it is read in place and not made ahead
  // of the function, since a module in an import cycle can be called before it runs.
  const kept = (on: string, own?: string) => {
    const from = `${on}[${core}.$instances][${name}.id]`;
    const found = own ? `(${own} = ${from})` : from;
    own ??= from;
    return `${found} !== undefined && ${own}.ownAt === ${own}.version ? ${own}.own : `;
  };

  const parts = [receiver, entity, target].filter((part) => part !== undefined);
  // A bracket at the start of a line would go on with the line above where no semicolon ends it.
  const opens = opensStatement(node, parents);
  if (!opens && parts.every((part) => /^(Identifier|Literal)$/.test(part.type))) {
    const [open, close] =
      outer(node, parents)?.type === 'ExpressionStatement' ? ['', ''] : ['(', ')'];
    const text = (part?: ESTree.Node) => part && emit.text(part);
    if (held) {
      const start = firstStatement(node, parents);
      const own = start === undefined ? undefined : emit.slot(start);
      output.appendLeft(call.start, `(${kept(text(receiver)!, own)}${ask}(`);
      output.overwrite(receiver.end, end, '))');
      return;
    }
    output.appendLeft(call.start, open + check(text(receiver)!, text(entity), text(target)));
    output.appendLeft(end, close);
    return;
  }
  // The check names each part again, so any other part is passed to a function that makes it.
  // A parameter that is given nothing is the variable of a read that goes through a function.
  const slot = `${emit.prefix}Slot`;
  const params = [on, entity && about, target && to, held && slot].filter(Boolean).join(', ');
  const asked = emit.wrap(
    params,
    held
      ? `${kept(on, slot)}${ask}(${on})`
      : check(on, entity && about, target && to) + written(on, entity && about, to)
  );
  output.appendLeft(call.start, asked + '(');
  parts.forEach(({ end: from }, k) => {
    const next = parts[k + 1];
    output.overwrite(from, next?.start ?? end, next ? ', ' : ')');
  });
}

/**
 * Adds a trait with the fields of a literal to any entity through a function made for the trait
 * and those fields, which takes the entity and the values. The values stay where they are, as
 * those of a spawn do.
 */
export function addTrait(c: Compilation, call: ESTree.CallExpression) {
  const { module, emit } = c;
  const callee = calledOn(call);
  if (callee?.method !== 'add' || callee.optional || call.arguments.length !== 1) return;
  const { receiver } = callee;
  // A world adds the trait to itself, so a function for entities would only be in between.
  const variable = module.variables.get(receiver);
  if (isQuery(receiver) || variable?.name === 'world' || module.worlds.has(variable!)) return;
  const [config] = call.arguments;
  if (config.type !== 'CallExpression' || config.optional || config.arguments.length !== 1) return;
  const info = module.known(config.callee);
  if (config.callee.type !== 'Identifier' || info?.kind !== 'trait') return;
  const value = config.arguments[0];
  const fields = value.type === 'SpreadElement' ? undefined : literalFields(value);
  if (!fields || ![...fields.keys()].every((name) => info.keys?.has(name))) return;
  const { name } = config.callee;
  const names = [...fields.keys()];
  const params = names.map((_, i) => `${emit.prefix}Value${i}`);
  const entity = `${emit.prefix}Entity`;
  const literal = names.map((field, i) => `${field}: ${params[i]}`).join(', ');
  const declare = (value: string) => emit.declare(module.readyAt([name]), value);
  const made = [name, ...names.map((field) => JSON.stringify(field))].join(', ');
  const ask = declare(`${emit.helper('$compiler')}.createTraitAdder(${made})`);
  const given = [entity, ...params].join(', ');
  const add = emit.wrap(
    given,
    `typeof ${entity} === 'number' ? ${ask}(${given}) : ${entity}.add(${name}({ ${literal} }))`
  );
  emit.output.appendLeft(call.start, add + '(');
  passValues(c, receiver.end, '', fields.values(), call.end);
}
