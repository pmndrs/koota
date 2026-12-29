import type { ESTree } from 'vite';
import type { Node } from 'estree';
import type { Compilation } from './types.ts';
import { chained, method } from './uses.ts';

/**
 * The values of a literal by field, in the order they run, when each can be passed on its own.
 * A spread, a getter or a computed key decides its fields when it runs. A function takes its
 * name from the field it is written in. Such a literal is passed whole.
 */
export function literalFields(node: ESTree.Expression) {
  if (node.type !== 'ObjectExpression' || !node.properties.length) return;
  const fields = new Map<string, ESTree.Expression>();
  for (const property of node.properties) {
    if (
      property.type !== 'Property' ||
      property.computed ||
      property.kind !== 'init' ||
      property.key.type !== 'Identifier' ||
      property.key.name === '__proto__' ||
      fields.has(property.key.name) ||
      /Function|Class/.test(property.value.type)
    )
      return;
    fields.set(property.key.name, property.value);
  }
  return fields;
}

/** Whether a receiver is a name or a field of one, which no other rewrite changes. */
function isPath(node: ESTree.Expression | ESTree.Super): boolean {
  if (node.type === 'TSNonNullExpression') return isPath(node.expression);
  if (node.type === 'MemberExpression') return !node.computed && isPath(node.object);
  return node.type === 'Identifier' || node.type === 'ThisExpression';
}

/**
 * Spawns a fixed list of traits through a function made for that list, which takes the values
 * by position. The values stay where they are, so they run in the same order and can hold
 * code that is optimized in turn. The traits decide, so a spawn can stand anywhere and its world
 * can be any name or field. The function finds out when it runs whether it was given one.
 *
 * This runs before any other rewrite around the call, since the others attach to the text
 * around the values.
 */
export function compileSpawn(c: Compilation, call: ESTree.CallExpression) {
  const { module, emit, spawns } = c;
  const { callee, arguments: args } = call;
  if (
    !args.length ||
    callee.type !== 'MemberExpression' ||
    method(callee) !== 'spawn' ||
    !isPath(callee.object) ||
    chained(call) ||
    spawns.has(call)
  )
    return;
  spawns.add(call);
  const traits = new Set<string>();
  const terms: string[] = [];
  const values: ESTree.Expression[] = [];
  for (const arg of args) {
    const config = arg.type === 'CallExpression' && !arg.optional ? arg : undefined;
    const trait = config ? config.callee : arg;
    if (trait.type !== 'Identifier' || traits.has(trait.name)) return;
    traits.add(trait.name);
    const kind = module.known(trait)?.kind;
    // A pair is made where it is written and passed on as the value.
    if (config && (kind === 'relation' || kind === 'identifier')) {
      values.push(config);
      terms.push(`[${trait.name}]`);
      continue;
    }
    if (kind !== 'trait' && (kind !== 'machine' || config)) return;
    const value = config?.arguments[0];
    if (!value) {
      terms.push(trait.name);
      continue;
    }
    if (config.arguments.length > 1 || value.type === 'SpreadElement') return;
    const fields = literalFields(value);
    values.push(...(fields?.values() ?? [value]));
    const names = [...(fields?.keys() ?? [])].map((name) => JSON.stringify(name));
    terms.push(`[${[trait.name, ...names].join(', ')}]`);
  }
  // The function is made where the last of its traits is, or by its first use when that can come
  // sooner.
  const names = [...traits];
  const start = Math.max(module.start, ...names.map((name) => module.readyAt.get(name) ?? 0));
  const lazy =
    names.some((name) => module.late.has(name)) || module.runsEarly(call as unknown as Node);
  const key = `${emit.helper('$compiler')}.createSpawner(${terms.join(', ')})`;
  const code = `${emit.lift(start, key, undefined, lazy)}(${emit.text(callee.object)}`;
  passValues(c, call.start, code, values, call.end);
}

/** Leaves the values of a call where they are and writes the code from from to end around them. */
export function passValues(
  { emit, positional }: Compilation,
  from: number,
  code: string,
  values: Iterable<ESTree.Expression>,
  end: number
) {
  for (const value of values) {
    positional.add(value);
    // The range of a value leaves out its parentheses, which only a sequence needs here.
    const sequence = value.type === 'SequenceExpression';
    emit.output.overwrite(from, value.start, `${code}, ${sequence ? '(' : ''}`);
    from = value.end;
    code = sequence ? ')' : '';
  }
  emit.output.overwrite(from, end, code + ')');
}

/**
 * Lets a loop that only counts and spawns the same traits start behind the rows that can be added
 * at once. Nothing else runs in between, and what the loop names has one value for as long as it
 * runs.
 */
export function compileSpawnLoop({ module, emit, spawns }: Compilation, loop: ESTree.ForStatement) {
  if (spawns.has(loop)) return;
  spawns.add(loop);
  const { init, test, update, body } = loop;
  if (init?.type !== 'VariableDeclaration' || init.declarations.length !== 1) return;
  const [{ id, init: from }] = init.declarations;
  if (id.type !== 'Identifier' || init.kind !== 'let' || !from) return;
  const counts = (node: ESTree.Node) => node.type === 'Identifier' && node.name === id.name;
  const settled = (node: ESTree.Node) => {
    const variable = node.type === 'Identifier' ? module.variables.get(node) : undefined;
    return (
      !!variable && !counts(node) && variable.references.every((ref) => !ref.isWrite() || ref.init)
    );
  };
  const number = (node: ESTree.Node) =>
    settled(node) || (node.type === 'Literal' && typeof node.value === 'number');
  if (!number(from) || test?.type !== 'BinaryExpression' || test.operator !== '<') return;
  if (!counts(test.left) || !number(test.right)) return;
  if (update?.type !== 'UpdateExpression' || update.operator !== '++') return;
  if (!counts(update.argument)) return;
  const only = body.type === 'BlockStatement' && body.body.length === 1 ? body.body[0] : body;
  const call = only.type === 'ExpressionStatement' ? only.expression : undefined;
  if (call?.type !== 'CallExpression' || chained(call) || !call.arguments.length) return;
  const { callee, arguments: args } = call;
  if (callee.type !== 'MemberExpression' || method(callee) !== 'spawn') return;
  if (!settled(callee.object)) return;
  if (!args.every((arg) => settled(arg.type === 'SpreadElement' ? arg.argument : arg))) return;
  const names = args.map((arg) => emit.text(arg)).join(', ');
  const [start, to] = [emit.text(from), emit.text(test.right)];
  // A short loop is left alone, which it finds out here rather than in a call. A start that is a
  // name can be anything a loop counts from, so it is compared and not calculated with.
  const long =
    from.type === 'Literal' ? `${to} > ${Number(from.value) + 16}` : `${to} > 16 && ${to} > ${start}`;
  const bounds = `${emit.text(callee.object)}, ${start}, ${to}`;
  emit.output.appendLeft(
    from.start,
    `${long} ? ${emit.helper('$compiler')}.spawnRows(${bounds}, [${names}]) : `
  );
}
