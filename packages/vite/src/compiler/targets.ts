import type { Node } from 'estree';
import { walk } from 'estree-walker';
import type { ESTree } from 'vite';
import type { Compilation, Module } from './types.ts';
import { method } from './uses.ts';

/**
 * Runs a query that names one target known as the code runs through a function made for its
 * terms, which takes the world and the target. The target stays where it is and can hold code
 * that is optimized in turn. The receiver can be anything with a query, which that function
 * finds out when it runs.
 *
 * A loop over the query needs no view, so it goes over a list the function returns.
 */
export function queryByTarget({ module, emit }: Compilation, call: ESTree.CallExpression) {
  const { callee, arguments: args } = call;
  if (call.optional || callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier')
    return;
  const name = method(callee);
  if (name !== 'query' && name !== 'queryFirst') return;
  // A namespace import of Koota has a query too, which defines one and asks no world.
  if (module.imports.name(callee)) return;
  const pair = dynamicPair(module, args);
  if (!pair) return;
  const [target] = pair.arguments;
  const relation = (pair.callee as ESTree.IdentifierReference).name;
  // The parameter carries the prefix, so it hides no trait or relation of the module.
  const held = `${emit.prefix}Target`;
  const loop =
    name === 'query' && args.every((term) => term === pair || testsTraits(module, term))
      ? loopOf(module, call)
      : undefined;
  const terms = args.map((term) => (term === pair ? `${relation}(${held})` : emit.text(term)));
  const names = [relation];
  for (const term of args) {
    if (term === pair) continue;
    walk(term as unknown as Node, {
      enter(node) {
        if (node.type === 'Identifier') names.push(node.name);
      },
    });
  }
  const make = loop ? 'createTargetList' : 'createTargetQuery';
  const rest = loop ? '' : `, ${name === 'queryFirst'}${args.length === 1 ? `, ${relation}` : ''}`;
  const site = emit.declare(
    module.readyAt(names),
    `${emit.helper('$compiler')}.${make}((${held}) => [${terms.join(', ')}]${rest})`
  );
  const { output } = emit;
  const run = `${site}(${callee.object.name}, `;
  if (loop) {
    const [list, index] = [emit.name(), emit.name()];
    output.overwrite(loop.left.start, target.start, `let ${list} = ${run}`);
    output.overwrite(
      target.end,
      loop.body.start,
      `), ${index} = 0; ${index} < ${list}.length; ${index}++) { ${emit.text(loop.left)} = ${list}[${index}]; `
    );
    // The body may end in code that is written over, which would take the brace with it.
    emit.last(() => output.appendLeft(loop.body.end, ' }'));
  } else {
    output.overwrite(call.start, target.start, run);
    output.overwrite(target.end, call.end, ')');
  }
}

/** The one term that is not the same on every call, when it is a pair with a target. */
export function dynamicPair(module: Module, terms: ESTree.Argument[]) {
  const dynamic = terms.filter((term) => !module.constant(term));
  const [pair] = dynamic;
  if (
    dynamic.length !== 1 ||
    pair.type !== 'CallExpression' ||
    pair.optional ||
    pair.callee.type !== 'Identifier' ||
    module.known(pair.callee)?.kind !== 'relation' ||
    pair.arguments.length !== 1 ||
    /^(SpreadElement|SequenceExpression|Literal)$/.test(pair.arguments[0].type)
  )
    return;
  return pair;
}

/** The loop over a query, when it names each entity anew. */
function loopOf({ parents }: Module, call: ESTree.CallExpression) {
  const loop = parents.get(call as unknown as Node) as ESTree.Node | undefined;
  if (loop?.type !== 'ForOfStatement' || loop.await || (loop.right as object) !== call) return;
  const { left } = loop;
  if (left.type !== 'VariableDeclaration' || !/^(const|let)$/.test(left.kind)) return;
  if (left.declarations[0].id.type === 'Identifier') return loop;
}

/** Whether a term asks for traits alone, which leaves the entities of a target in one list. */
export function testsTraits({ known, imports }: Module, term: ESTree.Argument): boolean {
  if (term.type !== 'CallExpression') return known(term)?.kind === 'trait';
  const factory = imports.name(term.callee);
  return (
    (factory === 'R' || factory === 'Read' || factory === 'Not') &&
    term.arguments.every((trait) => known(trait)?.kind === 'trait')
  );
}
