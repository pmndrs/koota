import type { Node } from 'estree';
import { walk } from 'estree-walker';
import type { ESTree } from 'vite';
import type { Compilation } from './types.ts';
import { method } from './uses.ts';

/**
 * Runs a query that names one target known as the code runs through a function made for its
 * terms, which takes the world and the target. The target stays where it is and can hold code
 * that is optimized in turn. The receiver can be anything with a query, which that function
 * finds out when it runs.
 */
export function queryByTarget({ module, emit }: Compilation, call: ESTree.CallExpression) {
  const { callee, arguments: args } = call;
  if (call.optional || callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier')
    return;
  const name = method(callee);
  if (name !== 'query' && name !== 'queryFirst') return;
  const dynamic = args.filter((term) => !module.constant(term));
  const [pair] = dynamic;
  if (
    dynamic.length !== 1 ||
    pair.type !== 'CallExpression' ||
    pair.optional ||
    pair.callee.type !== 'Identifier' ||
    module.known(pair.callee)?.kind !== 'relation' ||
    pair.arguments.length !== 1
  )
    return;
  const [target] = pair.arguments;
  if (/^(SpreadElement|SequenceExpression|Literal)$/.test(target.type)) return;
  const relation = pair.callee.name;
  if (module.runsEarly(call as unknown as Node)) return;
  // The parameter carries the prefix, so it hides no trait or relation of the module.
  const held = `${emit.prefix}Target`;
  const terms = args.map((term) => (term === pair ? `${relation}(${held})` : emit.text(term)));
  // It is made where the last thing it names is ready.
  let ready = module.readyAt.get(relation) ?? module.start;
  let waits = module.late.has(relation);
  for (const term of args) {
    if (term === pair) continue;
    walk(term as unknown as Node, {
      enter(node) {
        if (node.type !== 'Identifier') return;
        ready = Math.max(ready, module.readyAt.get(node.name) ?? 0);
        waits ||= module.late.has(node.name);
      },
    });
  }
  if (waits) return;
  const site = emit.lift(
    ready,
    `${emit.helper('$compiler')}.createTargetQuery((${held}) => [${terms.join(', ')}], ${name === 'queryFirst'}${args.length === 1 ? `, ${relation}` : ''})`
  );
  emit.output.overwrite(call.start, target.start, `${site}(${callee.object.name}, `);
  emit.output.overwrite(target.end, call.end, ')');
}
