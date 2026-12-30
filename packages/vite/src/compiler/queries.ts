import type { Node } from 'estree';
import type { ESTree } from 'vite';
import { keptReads, markedTerm, noteCallbackReads } from './reads.ts';
import type { Compilation, Host, Run, Slots } from './types.ts';
import { method } from './uses.ts';
import { recordTerms } from './views.ts';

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
  // a walk only while the walk has seen no other.
  const walked =
    parent?.type === 'MemberExpression' &&
    (parent.object as unknown) === call &&
    !parent.computed &&
    !parent.optional &&
    parent.property.type === 'Identifier' &&
    parent.property.name === 'each' &&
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
 * Walks an ordered relation's list with a selection through a function made for its terms, when
 * the list is an argument of a walk's callback and nothing is done with the view of the selection.
 */
export function walkOrdered(c: Compilation, host: Host, callback: Run, { records }: Slots) {
  const { module, emit } = c;
  for (const [info, { index }] of records) {
    const param = callback.params[index];
    const list = info.kind === 'ordered' && param ? module.variables.get(param) : undefined;
    if (!list || list.references.some((ref) => ref.isWrite())) continue;
    for (const { identifier } of list.references) {
      const above = (node: unknown) => module.parents.get(node as Node) as ESTree.Node | undefined;
      const select = above(above(identifier));
      const each = above(select);
      const walk = above(each);
      if (
        select?.type !== 'CallExpression' ||
        method(select.callee) !== 'select' ||
        (select.callee as ESTree.MemberExpression).object !== (identifier as unknown) ||
        select.optional ||
        !select.arguments.length ||
        !select.arguments.every(module.constant) ||
        each?.type !== 'MemberExpression' ||
        method(each) !== 'each' ||
        walk?.type !== 'CallExpression' ||
        walk.callee !== each ||
        walk.optional ||
        walk.arguments.length !== 1 ||
        above(walk)?.type !== 'ExpressionStatement'
      )
        continue;
      const [visit] = walk.arguments;
      if (visit.type === 'SpreadElement' || !opensWalk(emit, select, visit)) continue;
      if (visit.type === 'ArrowFunctionExpression' || visit.type === 'FunctionExpression')
        noteCallbackReads(c, visit, recordTerms(c, select.arguments), c.inputs);
      const terms = select.arguments.map((term) => markedTerm(c, term)).join(', ');
      const made = `${emit.helper('$compiler')}.createListWalk(${terms})`;
      const site = emit.lift(host.start, made, walk.start, host.lazy);
      emit.output.overwrite(walk.start, visit.start, `${site}(${identifier.name}, `);
    }
  }
}

/** Whether a view and the callback of its walk have nothing but `.each(` between them. */
export function opensWalk({ output }: Compilation['emit'], view: ESTree.Node, callback: ESTree.Node) {
  return /^\s*\.\s*each\s*\(\s*$/.test(output.original.slice(view.end, callback.start));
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
