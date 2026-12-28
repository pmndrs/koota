import type { Variable } from 'eslint-scope';
import type { ForStatement, MemberExpression, Node } from 'estree';
import { walk } from 'estree-walker';
import type { Compilation } from './types.ts';

/** What a loop can hold. None of these runs code the loop does not show, or leaves it early. */
const ALLOWED = new Set([
  'AssignmentExpression',
  'BinaryExpression',
  'BlockStatement',
  'BreakStatement',
  'CallExpression',
  'ConditionalExpression',
  'ContinueStatement',
  'DoWhileStatement',
  'EmptyStatement',
  'ExpressionStatement',
  'ForStatement',
  'Identifier',
  'IfStatement',
  'LabeledStatement',
  'Literal',
  'LogicalExpression',
  'MemberExpression',
  'SequenceExpression',
  'UnaryExpression',
  'UpdateExpression',
  'VariableDeclaration',
  'VariableDeclarator',
  'WhileStatement',
]);

/** A name or field from outside the loop, with the name the compiled loop has for it. */
type Taken = { name: string; from: string };

/**
 * Runs a loop as code of its own for the typed arrays it works on, where the loop only computes:
 * it reads and writes elements of arrays and numbers of its own, and calls nothing but Math. No
 * other code can run in between, so the arrays, the fields they are read from and the variables of
 * the function around it stay what they are until it ends. That makes the two the same.
 *
 * What the loop is given is only known when it runs, so the loop also stays where it is for every
 * other case. Loops that gain nothing are left alone. V8 compiles a loop that writes no elements,
 * or takes each at a position its own variable counts to, as well where it stands.
 *
 * The loop outermost in its function is the one that is compiled. When it cannot be, those inside
 * it are looked at on their own.
 */
export function compileLoops(c: Compilation) {
  const { module, emit } = c;
  if (/\beval\b/.test(emit.output.original)) return;
  for (const statement of module.ast.body) {
    let functions = 0;
    walk(statement as Node, {
      enter(node) {
        if (/Function/.test(node.type)) functions++;
        if (node.type !== 'ForStatement' || !functions) return;
        if (compileLoop(c, node, statement.range![0])) this.skip();
      },
      leave(node) {
        if (/Function/.test(node.type)) functions--;
      },
    });
  }
}

/** Counts by a fixed step toward an end that stays the same. */
function readHeader(node: ForStatement) {
  const { init, test, update } = node;
  if (init?.type !== 'VariableDeclaration' || init.kind !== 'let') return;
  const [first, ...others] = init.declarations;
  if (others.length || first.id.type !== 'Identifier' || !first.init) return;
  const { name } = first.id;
  if (test?.type !== 'BinaryExpression' || !/^[<>]=?$/.test(test.operator)) return;
  if (test.left.type !== 'Identifier' || test.left.name !== name) return;
  let step = 0;
  if (update?.type === 'UpdateExpression' && isNamed(update.argument, name)) {
    step = update.operator === '++' ? 1 : -1;
  } else if (update?.type === 'AssignmentExpression' && isNamed(update.left, name)) {
    let { operator, right } = update as { operator: string; right: Node };
    // The index can also be written as a sum, which the bounds keep within 32 bits.
    if (operator === '=' && right.type === 'BinaryExpression' && right.operator === '|') {
      if (right.right.type !== 'Literal' || right.right.value !== 0) return;
      right = right.left as Node;
    }
    if (operator === '=' && right.type === 'BinaryExpression' && isNamed(right.left as Node, name)) {
      operator = `${right.operator}=`;
      right = right.right;
    }
    if (right.type !== 'Literal' || !Number.isInteger(right.value)) return;
    if (operator === '+=') step = right.value as number;
    if (operator === '-=') step = -(right.value as number);
  }
  if (step === 0 || step > 0 !== test.operator.startsWith('<')) return;
  const inclusive = test.operator.endsWith('=');
  return { id: first.id, from: first.init, end: test.right as Node, step, inclusive };
}

const isNamed = (node: Node, name: string) => node.type === 'Identifier' && node.name === name;

function compileLoop(c: Compilation, loop: ForStatement, start: number) {
  const { module, emit, totals } = c;
  const { variables, parents } = module;
  const { original } = emit.output;
  const header = readHeader(loop);
  if (!header) return false;
  // Its own label goes with the loop.
  const around = parents.get(loop);
  const label = around?.type === 'LabeledStatement' ? around.label.name : undefined;
  if (label && parents.get(around!)?.type === 'LabeledStatement') return false;
  const loopStart = label ? around!.range![0] : loop.range![0];
  const loopEnd = loop.range![1];
  // A kernel is a copy of its callback that reads columns in place of these nodes. What is put
  // before a loop would still name the record they belong to.
  const isInKernel = c.kernels.some(({ edits }) =>
    edits.some(({ node }) => node.start < loopEnd && node.end > loopStart)
  );
  if (isInKernel) return false;
  const text = (node: Node) => original.slice(...node.range!);
  const isTop = (variable: Variable) => variable.scope.type === 'module';
  const isInside = (variable: Variable) =>
    variable.defs.length > 0 &&
    variable.defs.every(({ name }) => name.range![0] >= loopStart && name.range![1] <= loopEnd);

  const arrays = new Map<string, Taken>();
  const fields = new Map<string, Taken>();
  const values = new Set<Variable>();
  const written = new Set<Variable>();
  /** The variables that arrays and fields are read from. */
  const owners = new Set<Variable>();
  /** Where the loop reads a field from outside, which the compiled loop has under a name. */
  const edits: { range: [number, number]; name: string }[] = [];
  /** The variables of the loop, each with the values it is given. */
  const assigned: [Variable, Node][] = [];
  const indices: Node[] = [];
  /** The fields that are read, by the text of the object that has them. */
  const reads = new Map<string, Set<string>>();
  let nested = false;
  let writesElements = false;
  let leaves = false;

  /** A name or a field of one from outside the loop. */
  function path(node: Node): string | undefined {
    if (node.type === 'Identifier') {
      const variable = variables.get(node);
      if (!variable || isInside(variable) || totals.has(variable)) return;
      owners.add(variable);
      return node.name;
    }
    if (node.type !== 'MemberExpression' || node.computed || node.optional) return;
    const object = path(node.object as Node);
    if (!object) return;
    const key = text(node.property as Node);
    reads.set(object, (reads.get(object) ?? new Set()).add(`'${key}'`));
    return `${object}?.${key}`;
  }

  function take(from: Map<string, Taken>, node: Node, kind: string) {
    const read = path(node);
    if (!read) return false;
    let taken = from.get(read);
    if (!taken) {
      from.set(read, (taken = { name: `${emit.prefix}${kind}${from.size}`, from: read }));
    }
    edits.push({ range: node.range!, name: taken.name });
    return true;
  }

  const isMath = (node: Node) =>
    node.type === 'MemberExpression' &&
    !node.computed &&
    !node.optional &&
    node.object.type === 'Identifier' &&
    node.object.name === 'Math' &&
    !variables.get(node.object)?.defs.length;

  function assign(target: Node, value?: Node) {
    if (target.type === 'MemberExpression') {
      writesElements ||= target.computed;
      return target.computed;
    }
    if (target.type !== 'Identifier') return false;
    const variable = variables.get(target);
    if (!variable || variable.defs[0]?.type === 'ImportBinding') return false;
    if (variable.defs[0]?.type === 'Variable' && variable.defs[0].parent.kind === 'const')
      return false;
    written.add(variable);
    if (value) assigned.push([variable, value]);
    return true;
  }

  function accept(node: Node, enter: (child: Node) => void): boolean {
    if (!ALLOWED.has(node.type)) return false;
    switch (node.type) {
      case 'Identifier': {
        if (node.name === 'undefined' || node.name === 'NaN' || node.name === 'Infinity')
          return !variables.get(node)?.defs.length;
        const variable = variables.get(node);
        if (!variable || totals.has(variable)) return false;
        if (isInside(variable)) return true;
        // One that is declared further down cannot be read before the loop, even if the loop
        // never comes to reading it.
        if (variable.identifiers.some((name) => name.range![0] > loopEnd) && !isTop(variable))
          return false;
        values.add(variable);
        return true;
      }
      case 'Literal':
        return typeof node.value === 'number' || typeof node.value === 'boolean';
      case 'MemberExpression':
        if (isMath(node)) return true;
        if (!node.computed) return take(fields, node, 'f');
        if (node.optional || !take(arrays, node.object as Node, 'a')) return false;
        indices.push(node.property as Node);
        enter(node.property as Node);
        return true;
      case 'CallExpression':
        if (node.optional || !isMath(node.callee as Node)) return false;
        node.arguments.forEach((argument) => enter(argument as Node));
        return true;
      case 'BinaryExpression':
        if (node.operator === 'in' || node.operator === 'instanceof') return false;
        break;
      case 'UnaryExpression':
        if (node.operator === 'delete') return false;
        break;
      case 'AssignmentExpression':
        if (!assign(node.left as Node, node.right as Node)) return false;
        break;
      case 'UpdateExpression':
        if (!assign(node.argument as Node)) return false;
        break;
      case 'VariableDeclaration':
        // A var belongs to the function around the loop.
        if (node.kind !== 'let' && node.kind !== 'const') return false;
        for (const { id, init } of node.declarations) {
          const variable = id.type === 'Identifier' ? variables.get(id) : undefined;
          if (!variable) return false;
          if (init) {
            assigned.push([variable, init as Node]);
            enter(init as Node);
          }
        }
        return true;
      case 'BreakStatement':
      case 'ContinueStatement':
        for (let target = parents.get(node); target; target = parents.get(target)) {
          const isTarget = node.label
            ? target.type === 'LabeledStatement' && target.label.name === node.label.name
            : /^(For|While|DoWhile)Statement$/.test(target.type);
          if (target === loop && !isTarget && node.label?.name !== label) return false;
          if (!isTarget && target !== loop) continue;
          if (target === loop && node.type === 'BreakStatement') leaves = true;
          return true;
        }
        return false;
      case 'LabeledStatement':
        enter(node.body as Node);
        return true;
      case 'ForStatement':
      case 'WhileStatement':
      case 'DoWhileStatement':
        nested = true;
    }
    for (const key in node) {
      const value = (node as unknown as Record<string, unknown>)[key];
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof (child as Node).type === 'string') enter(child as Node);
      }
    }
    return true;
  }

  function check(node: Node): boolean {
    let accepted = true;
    return (
      accept(node, (child) => {
        accepted &&= check(child);
      }) && accepted
    );
  }

  if (!check(loop.body)) return false;
  const body = [...edits];
  const kept = [...values].filter((variable) => !written.has(variable));
  const taken = [...fields.values()];
  // The header is worked out where the loop stands, from what the loop leaves alone.
  const elements = arrays.size;
  if (!check(header.from) || !check(header.end) || arrays.size !== elements) return false;
  // Both are worked out more than once and the end only before the loop, so neither can write or
  // differ from one time to the next.
  let isStable = true;
  for (const part of [header.from, header.end]) {
    walk(part, {
      enter(node) {
        // The text of a sequence would be more than one argument.
        if (/^(Assignment|Update|Sequence)Expression$/.test(node.type)) isStable = false;
        if (node.type === 'MemberExpression') {
          if (isMath(node) && text(node.property as Node) === 'random') isStable = false;
          // An element can be one the loop writes, through any array that shares its memory.
          if (part === header.end && node.computed) isStable = false;
        }
        const variable = part === header.end && node.type === 'Identifier' && variables.get(node);
        if (variable && (written.has(variable) || isInside(variable))) isStable = false;
      },
    });
  }
  // Where the loop stopped tells whether it was left early, which only holds when it alone counts.
  if (
    leaves &&
    [...written].some(({ name, defs }) => name === header.id.name && defs[0].name === header.id)
  )
    return false;
  if (!isStable || !writesElements || [...owners].some((owner) => written.has(owner))) return false;

  const state = [...written].filter((variable) => !isInside(variable));
  if (!looksUp(indices, assigned, state, variables)) return false;

  const index = header.id.name;
  // A name of the module that is never assigned keeps its value, so that is made part of the code.
  const isConstant = (variable: Variable) =>
    variable.defs[0]?.type === 'ImportBinding' ||
    (isTop(variable) &&
      variable.defs[0]?.type === 'Variable' &&
      variable.defs[0].parent.kind === 'const');
  const constants = kept.filter(isConstant).map(({ name }) => ({ name, from: name }));
  const inputs = [
    ...state.map(({ name }) => ({ name, from: name })),
    ...kept.filter((value) => !isConstant(value)).map(({ name }) => ({ name, from: name })),
    ...taken,
  ];
  const list = [...arrays.values()];
  let code = original.slice(...loop.body.range!);
  const [bodyStart] = loop.body.range!;
  for (const { range, name } of body.sort((a, b) => b.range[0] - a.range[0]))
    code = code.slice(0, range[0] - bodyStart) + name + code.slice(range[1] - bodyStart);
  const names = (inputs: Taken[]) => inputs.map(({ name }) => name);
  const [own] = names(list);
  const bound = names([...list, ...constants]);
  const hold = bound.map((name, i) => `${name} = ${own}b${i}`).join(', ');
  // Which values are whole numbers is one more constant, so V8 takes only one side of each hint.
  const hints = names(inputs)
    .slice(0, 31)
    .map((name, i) => `${name} = ${own}w & ${1 << i} ? ${name} | 0 : ${name};`)
    .join(' ');
  const params = [`${own}from`, `${own}end`, ...names(inputs)].join(', ');
  // V8 makes code for the values a function closes over while it has one closure, so each copy
  // is written out. It knows all of an array once a const of the function itself holds it.
  const copy = `(${[`${own}w`, ...bound.map((_, i) => `${own}b${i}`)].join(', ')}) => function ${nameOf(loop, parents)}(${params}) {
const ${hold}, ${own}to = ${own}end | 0;
${hints}
let ${index} = ${own}from | 0;
${label ? `${label}: ` : ''}for (; ${index} ${header.step > 0 ? '<' : '>'} ${own}to; ${index} += ${header.step}) ${code}
return [${[index, ...names(inputs).slice(0, state.length)].join(', ')}];
}`;
  const shape = {
    step: header.step,
    nested,
    arrays: list.length,
    constants: constants.length,
    writes: state.length,
  };
  const runtime = emit.helper('$loops');
  const maker = emit.lift(
    start,
    `${runtime}.createArrayLoop(${JSON.stringify(shape)}, [${Array(4).fill(copy).join(', ')}])`,
    loopStart,
    true
  );
  const [from, end] = [text(header.from), text(header.end)];
  // The compiled loop stops before its end.
  const stop = header.inclusive ? `(${end}) ${header.step > 0 ? '+' : '-'} 1` : end;
  // Looking for the code of a shorter loop would cost more than it saves.
  const long = Math.abs(header.step) * (nested ? 64 : 2048);
  const range = header.step > 0 ? `${from}, ${end}` : `${end}, ${from}`;
  const run = emit.name();
  const given = [...list, ...constants, ...inputs].map(({ from }) => from);
  const call = `${run}(${[from, stop, ...inputs.map(({ from }) => from)].join(', ')})`;
  // The variables that the loop writes come back in a list.
  const result = emit.name();
  const back = state.map(({ name }, i) => `${name} = ${result}[${i}];`).join(' ');
  // V8 no longer trusts the type of an array that went into a call, and checks it again on every
  // turn of a loop that reads it behind a branch. An element read before the loop settles it.
  const settle = list.map(({ from }) => `${from}?.[0];`).join(' ');
  // A field that is a getter could change while the loop runs, so there the loop runs as written.
  const checks = [...reads].map(
    ([object, keys]) => ` && ${runtime}.holdsValues(${object}, ${[...keys].join(', ')})`
  );
  emit.output.appendLeft(
    loopStart,
    `{ const ${run} = ${runtime}.isLong(${range}, ${long}) ? ${maker}(${given.join(', ')}) : undefined;
if (${run}${checks.join('')}) { ${back ? `const ${result} = ${call}; ${back}` : `${call};`} } else { ${settle} `
  );
  emit.output.appendRight(loopEnd, ' } }');
  return true;
}

/** Names a compiled loop after the function it is in, for a profile or an error to show. */
function nameOf(loop: Node, parents: WeakMap<Node, Node>) {
  for (let node = parents.get(loop); node; node = parents.get(node)) {
    if (!/Function/.test(node.type)) continue;
    const parent = parents.get(node);
    const own = 'id' in node ? (node.id as Node | null) : undefined;
    const id = own ?? (parent?.type === 'VariableDeclarator' ? parent.id : undefined);
    if (id?.type === 'Identifier') return `${id.name}_loop`;
  }
  return 'loop';
}

/**
 * Whether an element is taken at a position that comes from an element of an array, or from a
 * total the loop keeps, as when it appends to a list.
 */
function looksUp(
  indices: Node[],
  given: [Variable, Node][],
  state: Variable[],
  variables: WeakMap<object, Variable>
) {
  const read = new Set(state);
  const holdsElement = (node: Node) => {
    let found = false;
    walk(node, {
      enter(child) {
        if ((child as MemberExpression).type === 'MemberExpression') {
          found ||= (child as MemberExpression).computed;
        } else if (child.type === 'Identifier') {
          const variable = variables.get(child);
          found ||= !!variable && read.has(variable);
        }
      },
    });
    return found;
  };
  for (let size = -1; size !== read.size;) {
    size = read.size;
    for (const [variable, value] of given) if (holdsElement(value)) read.add(variable);
  }
  return indices.some(holdsElement);
}
