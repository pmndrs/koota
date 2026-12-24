import type { ESTree } from 'vite';
import type { Compilation, Host } from './types.ts';
import { method } from './uses.ts';

/**
 * The values of a literal by field, in the order they run, when each can be passed on its own.
 * A spread, a getter or a computed key decides its fields when it runs. A function takes its
 * name from the field it is written in. Such a literal is passed whole.
 */
function literalFields(node: ESTree.Expression) {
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

/**
 * Spawns a fixed list of traits through a function made for that list, which takes the values
 * by position. The values stay where they are, so they run in the same order and can hold
 * code that is optimized in turn.
 *
 * This runs before any other rewrite of the function, since the others attach to the text
 * around the values.
 */
export function compileSpawn(
  { module, emit, positional }: Compilation,
  host: Host,
  call: ESTree.CallExpression
) {
  const { callee, arguments: args } = call;
  if (
    call.optional ||
    !args.length ||
    callee.type !== 'MemberExpression' ||
    method(callee) !== 'spawn' ||
    module.variables.get(callee.object) !== host.world
  )
    return;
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
  const key = `${emit.helper('$compiler')}.createSpawner(${terms.join(', ')})`;
  let from = call.start;
  let code = `${emit.lift(host.start, key, undefined, host.lazy)}(${emit.text(callee.object)}`;
  for (const value of values) {
    positional.add(value);
    // The range of a value leaves out its parentheses, which only a sequence needs here.
    const sequence = value.type === 'SequenceExpression';
    emit.output.overwrite(from, value.start, `${code}, ${sequence ? '(' : ''}`);
    from = value.end;
    code = sequence ? ')' : '';
  }
  emit.output.overwrite(from, call.end, code + ')');
}
