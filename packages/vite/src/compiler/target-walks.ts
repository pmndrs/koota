import type { Scope } from 'eslint-scope';
import type { Node } from 'estree';
import type { ESTree } from 'vite';
import { readKernel } from './columns.ts';
import { dynamicPair, testsTraits } from './targets.ts';
import type { Compilation, Host, Module } from './types.ts';
import { recordTerms } from './views.ts';

/**
 * Writes a walk over the sources of one target as a loop in the function that runs it. A target
 * most often has a handful of sources, so starting a walk costs more than walking it. The walk
 * stays beside the loop as it is written, for when the engine says the loop cannot stand in.
 *
 * The body has to read as a kernel does, from columns alone. A callback given by name can be
 * read too, where every name it uses means the same at the walk.
 */
export function walkTarget(
  c: Compilation,
  host: Host,
  call: ESTree.CallExpression,
  source: ESTree.CallExpression,
  statement: ESTree.Node
) {
  const { module, emit } = c;
  const { known } = module;
  const { arguments: args } = source;
  const pair = dynamicPair(module, args);
  if (pair?.arguments[0].type !== 'Identifier' || !known(pair.callee)?.store?.tag) return;
  if ((call.callee as ESTree.MemberExpression).object !== source || call.arguments.length !== 1)
    return;
  const others = args.filter((term) => term !== pair);
  if (!others.every((term) => known(term)?.kind === 'Self' || testsTraits(module, term))) return;
  const [given] = call.arguments;
  const callback = module.namedFunction(given) ?? given;
  if (callback.type !== 'ArrowFunctionExpression') return;
  if (callback !== given && (callback.end > call.start || !sameNames(module, callback, call))) return;
  const { prefix: p } = emit;
  const terms = recordTerms(c, others);
  const kernel = readKernel(c, host, callback, terms, false, p, `${p}entity`);
  // These ask the engine about a whole table.
  if (!kernel || kernel.tests.size || kernel.copies.size || kernel.lengths.size) return;
  if (kernel.nested.length) return;
  for (const { node } of kernel.edits) c.projected.add(node as unknown as Node);

  const helper = (name: string) =>
    emit.lift(host.start, `${emit.helper('$compiler')}.${name}`, undefined, host.lazy);
  const relation = emit.text(pair.callee);
  const list = args.map((term) => (term === pair ? `${relation}(${p}Target)` : emit.text(term)));
  // The callback is handed each term in turn but a tag.
  const handed = terms.filter((term) => !known(term)?.tag);
  const columns = [...kernel.columns.values()].map(
    ({ place, field }) => `, [${emit.text(handed[place])}, '${field}']`
  );
  const start = emit.lift(
    host.start,
    `${emit.helper('$compiler')}.createTargetWalk((${p}Target) => [${list.join(', ')}]${columns.join('')})`,
    call.start,
    host.lazy
  );
  const [idOf, archetypeOf, rowOf, end] = [
    'getEntityId',
    'readArchetypeId',
    'readRow',
    'endTargetWalk',
  ].map(helper);
  c.loops.push((copy) => {
    for (const { node, text } of kernel.edits) copy.overwrite(node.start, node.end, text);
    const names = [...kernel.columns.keys()];
    const taken = kernel.taken.map((take) =>
      typeof take === 'string'
        ? take
        : `${copy.slice(take.pattern.start, take.pattern.end)} = ${take.from}`
    );
    const step = copy.slice(callback.body!.start, callback.body!.end);
    // V8 runs a loop inside a finally slower than one inside a catch.
    const ends = `${end}(${p}walk, ${p}list);`;
    emit.output.appendLeft(
      statement.start,
      `{ const ${p}walk = ${start}(${host.world.name}, ${emit.text(pair.arguments[0])});
if (${p}walk === undefined) { `
    );
    emit.output.prependRight(
      statement.end,
      ` } else {
  const { sources: ${p}list, rows: ${p}at, passes: ${p}passes, columns: [${names.map((name) => `${name}s`).join(', ')}] } = ${p}walk;
  try {
    ${p}rows: for (let ${p}i = 0; ${p}i < ${p}list.length; ${p}i++) {
      const ${p}entity = ${p}list[${p}i], ${p}id = ${idOf}(${p}entity), ${p}table = ${archetypeOf}(${p}at, ${p}id);
      if (${p}passes[${p}table] !== 1) continue;
      const ${[`${p}row = ${rowOf}(${p}at, ${p}id)`, ...names.map((name) => `${name} = ${name}s[${p}table]`)].join(', ')};
      ${taken.length ? `{ let ${taken.join(', ')}; ${step} }` : step}
    }
  } catch (${p}error) { ${ends} throw ${p}error; }
  ${ends}
} }`
    );
  });
}

/** Whether every name a function takes from around it means the same at another place. */
function sameNames({ scopes, parents }: Module, run: ESTree.Node, place: ESTree.Node) {
  let node = place as unknown as Node | undefined;
  let scope: Scope | null = null;
  while (node && !(scope = scopes.acquire(node, true))) node = parents.get(node);
  return scopes.acquire(run as unknown as Node)!.through.every(({ identifier, resolved }) => {
    let at = scope;
    while (at && !at.set.has((identifier as { name: string }).name)) at = at.upper;
    return (at?.set.get((identifier as { name: string }).name) ?? null) === resolved;
  });
}
