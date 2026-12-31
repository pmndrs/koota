import type { ESTree } from 'vite';
import type { Compilation, Definition, Host, Run, Slots } from './types.ts';
import { method } from './uses.ts';

/** Whether a call asks the host's world for a query or for the first entity of one. */
export function isQuery({ module }: Compilation, host: Host, node: ESTree.CallExpression) {
  const { callee } = node;
  return (
    !node.optional &&
    callee.type === 'MemberExpression' &&
    module.variables.get(callee.object) === host.world &&
    (method(callee) === 'query' || method(callee) === 'queryFirst')
  );
}

/**
 * The call that makes a view: a query of the world or a selection of a view, kept in a const
 * or not.
 */
export function viewOf(
  c: Compilation,
  host: Host,
  node: ESTree.Expression
): ESTree.CallExpression | undefined {
  if (node.type === 'Identifier') {
    const declaration = c.module.variables.get(node)?.defs[0];
    if (
      declaration?.type !== 'Variable' ||
      declaration.parent.kind !== 'const' ||
      declaration.node.id.type !== 'Identifier' ||
      declaration.node.init?.type !== 'CallExpression'
    )
      return;
    const value = declaration.node.init as unknown as ESTree.CallExpression;
    // A name has no value until its declaration is over, so the search only goes back.
    if (value.end > node.start) return;
    node = value;
  }
  if (node.type !== 'CallExpression' || node.optional) return;
  if (isQuery(c, host, node) && method(node.callee) === 'query') return node;
  if (
    node.callee.type === 'MemberExpression' &&
    method(node.callee) === 'select' &&
    viewOf(c, host, node.callee.object as ESTree.Expression)
  )
    return node;
}

/**
 * The terms of a view in the order a callback is handed them. A Not hands nothing, and an R or a
 * Read hands what it holds.
 */
export function recordTerms({ module }: Compilation, terms: ESTree.Argument[]) {
  const result: ESTree.Argument[] = [];
  for (const term of terms) {
    if (term.type === 'CallExpression' && module.constant(term)) {
      const kind = module.imports.name(term.callee);
      if (kind === 'Not') continue;
      if (kind === 'R' || kind === 'Read') {
        result.push(...term.arguments);
        continue;
      }
    }
    result.push(term);
  }
  return result;
}

/** Whether a view leaves rows of its tables out, by a tag, a state, a pair or a term it must lack. */
export function filters(c: Compilation, host: Host, call: ESTree.CallExpression): boolean {
  if (method(call.callee) === 'select') {
    const source = (call.callee as ESTree.MemberExpression).object as ESTree.Expression;
    return filters(c, host, viewOf(c, host, source)!);
  }
  return call.arguments.some((term) => {
    const info = c.module.known(term);
    if (info) return !!info.tag || info.kind === 'machine';
    if (term.type !== 'CallExpression') return false;
    return (
      c.module.imports.name(term.callee) === 'Not' || c.module.known(term.callee)?.kind === 'relation'
    );
  });
}

/**
 * Reads the terms of a walk for what each parameter of its callback holds. Nothing when a term
 * hands the callback a number of arguments the terms do not show, or when a trait is named twice.
 * A walk by rows is a forEach, whose callback takes the entity first and no record.
 */
export function walkSlots(
  { module }: Compilation,
  callback: Run,
  terms: ESTree.Argument[],
  byRows = false
): Slots | undefined {
  if (!callback.body) return;
  const records = new Map<Definition, { term: ESTree.Argument; index: number }>();
  let position = 0;
  let entity: ESTree.Node | undefined = byRows ? callback.params[0] : undefined;
  for (const term of terms) {
    const info = module.known(term);
    if (info?.tag) continue;
    // Self, Index, Row and Archetype occupy a callback position wherever they appear in the query.
    if (
      !byRows &&
      (info?.kind === 'Self' ||
        info?.kind === 'Index' ||
        info?.kind === 'Row' ||
        info?.kind === 'Archetype')
    ) {
      if (info.kind === 'Self') entity = callback.params[position];
      position++;
      continue;
    }
    // A trait that holds data hands one record, which the callback can be read for. So does an
    // ordered list, which reports every edit of its own, so that no walk writes it.
    if (
      info?.fields ||
      (!byRows && (info?.kind === 'ordered' || (info?.kind === 'trait' && info.tag === false)))
    ) {
      if (records.has(info)) return;
      records.set(info, { term, index: position++ });
      continue;
    }
    // Such a term is left as it is, but the arguments after it still have to be counted.
    const places = byRows ? undefined : module.handed(term);
    if (places === undefined) return;
    position += places;
  }
  return { records, entity };
}
