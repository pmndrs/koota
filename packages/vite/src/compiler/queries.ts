import type { Node } from 'estree';
import type { ESTree } from 'vite';
import { keptReads, markedTerm } from './reads.ts';
import type { Compilation, Host } from './types.ts';
import { method } from './uses.ts';

/**
 * Makes a query written out with fixed terms once. A walk has settled by now what the query is
 * given: the terms it only reads, and the entity and index of a forEach that became an each.
 */
export function compileQuery(
  c: Compilation,
  host: Host,
  call: ESTree.CallExpression,
  parent: Node | null
) {
  const { module, emit, on } = c;
  const { callee, arguments: args } = call;
  if (!on.queries || !args.every(module.constant)) return;
  if (method(callee) === 'query') keptReads(c, call, parent);
  const terms = args.map((term) => markedTerm(c, term)).join(', ');
  const indexed = c.converted.get(call);
  const parameters =
    indexed === undefined
      ? terms
      : `${emit.helper('Read')}(${terms}), ${emit.helper('Self')}${indexed ? ', ' + emit.helper('Index') : ''}`;
  // A query walked where it is written gets a query of its own, and so a walk of its own.
  // Two walks of the same terms would share one otherwise, and V8 inlines a callback into
  // a walk only while the walk has seen no other. The place also keeps its view, so a query
  // asked for its tables where it is written gets one too and looks nothing up.
  const walked =
    parent?.type === 'MemberExpression' &&
    (parent.object as unknown) === call &&
    !parent.computed &&
    !parent.optional &&
    parent.property.type === 'Identifier' &&
    (parent.property.name === 'each' || parent.property.name === 'tables') &&
    module.parents.get(parent)?.type === 'CallExpression';
  if (walked) {
    const site = siteQuery(c, host, call.start, parameters);
    const { object } = callee as ESTree.MemberExpression;
    emit.output.overwrite(call.start, call.end, `${site}(${emit.text(object)})`);
    return;
  }
  const key = emit.lift(
    host.start,
    `${emit.helper('createQuery')}(${parameters})`,
    undefined,
    host.lazy
  );
  emit.output.overwrite(call.start, call.end, `${emit.text(callee)}(${key})`);
}

/** A query of its own for one place in the code, which is called with the world. */
export function siteQuery({ emit }: Compilation, host: Host, place: number, terms: string) {
  const made = `${emit.helper('$compiler')}.createSiteQuery(${terms})`;
  return emit.lift(host.start, made, place, host.lazy);
}

/**
 * Whether a view is only used by the member read off it, so nothing can tell which view it was.
 * A walk returns its view, which has to go nowhere.
 */
function staysInPlace({ module }: Compilation, call: ESTree.CallExpression, member: Node | null) {
  if (member?.type !== 'MemberExpression' || (member.object as unknown) !== call) return false;
  const name = method(member as unknown as ESTree.Expression);
  if (name !== 'each') return ['get', 'tables', 'length', 'first'].includes(name!);
  const walk = module.parents.get(member);
  return walk?.type === 'CallExpression' && module.parents.get(walk)?.type === 'ExpressionStatement';
}

/**
 * Makes the terms of a selection once. A selection used where it is written gets a list of its
 * own. It is found by that list instead of by what the list holds, and its lookup and walk are
 * seen by no other place.
 */
export function compileSelection(
  c: Compilation,
  host: Host,
  call: ESTree.CallExpression,
  parent: Node | null
) {
  const { module, emit, on } = c;
  const { output } = emit;
  const { arguments: args } = call;
  const callee = call.callee as ESTree.MemberExpression;
  if (!on.queries) return;
  const lift = (value: string, site?: number) => emit.lift(host.start, value, site, host.lazy);
  if (args.every(module.constant)) {
    keptReads(c, call, parent);
    const from = callee.object.end;
    if (
      staysInPlace(c, call, parent) &&
      /^\s*\.\s*select\s*\(/.test(output.original.slice(from, args[0].start))
    ) {
      const compiler = emit.helper('$compiler');
      const terms = args.map((term) => markedTerm(c, term)).join(', ');
      const list = lift(`${compiler}.createOwnParameters(${terms})`, call.start);
      output.appendLeft(call.start, `${compiler}.selectOwn(`);
      output.overwrite(from, call.end, `, ${list})`);
      return;
    }
  }
  for (const term of args) {
    if (on.reads && c.inputs.has(term))
      output.overwrite(term.start, term.end, lift(markedTerm(c, term)));
    else if (term.type === 'CallExpression' && module.constant(term))
      output.overwrite(term.start, term.end, lift(emit.text(term)));
  }
}
