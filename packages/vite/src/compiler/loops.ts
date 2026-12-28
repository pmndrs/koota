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

/** Iterations below which a loop runs as written, since starting it otherwise would not pay. */
const LONG = 512;
const NESTED_LONG = 64;

/** A name or field from outside the loop, with the name the compiled loop has for it. */
type Taken = { name: string; from: string };

/**
 * Runs a loop as code of its own for the typed arrays it works on, where the loop only computes:
 * it reads and writes elements of arrays and numbers of its own, and calls nothing but Math. No
 * other code can run in between, so the arrays, the fields they are read from and the variables of
 * the function around it stay what they are until it ends. That makes the two the same.
 *
 * Whether the arrays are typed and the rest are numbers is known when it runs, so the loop stays
 * where it is for every other case. It also stays as it is when it is short, and when it takes
 * each element at a position its own variable counts to, which V8 compiles as well where it stands.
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
      enter(node, parent) {
        if (/Function/.test(node.type)) functions++;
        if (node.type !== 'ForStatement' || !functions || parent?.type === 'LabeledStatement') return;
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
  if (test?.type !== 'BinaryExpression' || !/^[<>]$/.test(test.operator)) return;
  if (test.left.type !== 'Identifier' || test.left.name !== name) return;
  let step = 0;
  if (update?.type === 'UpdateExpression' && isNamed(update.argument, name)) {
    step = update.operator === '++' ? 1 : -1;
  } else if (update?.type === 'AssignmentExpression' && isNamed(update.left, name)) {
    const { operator, right } = update;
    if (right.type !== 'Literal' || !Number.isInteger(right.value)) return;
    if (operator === '+=') step = right.value as number;
    if (operator === '-=') step = -(right.value as number);
  }
  if (step === 0 || step > 0 !== (test.operator === '<')) return;
  return { id: first.id, from: first.init, end: test.right as Node, step };
}

const isNamed = (node: Node, name: string) => node.type === 'Identifier' && node.name === name;

function compileLoop(c: Compilation, loop: ForStatement, start: number) {
  const { module, emit, totals } = c;
  const { variables, parents } = module;
  const { original } = emit.output;
  const header = readHeader(loop);
  if (!header) return false;
  const [loopStart, loopEnd] = loop.range!;
  const text = (node: Node) => original.slice(...node.range!);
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
  const given: [Variable, Node][] = [];
  const indices: Node[] = [];
  let nested = false;

  /** A name or a field of one from outside the loop. It reads undefined where one is missing. */
  function path(node: Node): string | undefined {
    if (node.type === 'Identifier') {
      const variable = variables.get(node);
      if (!variable || isInside(variable) || totals.has(variable)) return;
      owners.add(variable);
      return node.name;
    }
    if (node.type !== 'MemberExpression' || node.computed || node.optional) return;
    const object = path(node.object as Node);
    return object && `${object}?.${text(node.property as Node)}`;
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
    if (target.type === 'MemberExpression') return target.computed;
    if (target.type !== 'Identifier') return false;
    const variable = variables.get(target);
    if (!variable || variable.defs[0]?.type === 'ImportBinding') return false;
    if (variable.defs[0]?.type === 'Variable' && variable.defs[0].parent.kind === 'const')
      return false;
    written.add(variable);
    if (value) given.push([variable, value]);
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
        if (!isInside(variable)) values.add(variable);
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
            given.push([variable, init as Node]);
            enter(init as Node);
          }
        }
        return true;
      case 'BreakStatement':
      case 'ContinueStatement':
        if (node.label) return false;
        if (node.type === 'BreakStatement') {
          let around = parents.get(node);
          while (around && !/^(For|While|DoWhile)Statement$/.test(around.type))
            around = parents.get(around);
          if (around === loop) return false;
        }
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
  // Both are worked out more than once, so neither can write, and the end has to stay the same.
  let isStable = true;
  for (const part of [header.from, header.end]) {
    walk(part, {
      enter(node) {
        if (/^(Assignment|Update)Expression$/.test(node.type)) isStable = false;
        const variable = part === header.end && node.type === 'Identifier' && variables.get(node);
        if (variable && (written.has(variable) || isInside(variable))) isStable = false;
      },
    });
  }
  if (!isStable || !arrays.size || [...owners].some((owner) => written.has(owner))) return false;

  const state = [...written].filter((variable) => !isInside(variable));
  if (!looksUp(indices, given, state, variables)) return false;

  const index = header.id.name;
  const { prefix } = emit;
  const inputs = [
    ...state.map(({ name }) => ({ name, from: name })),
    ...kept.map(({ name }) => ({ name, from: name })),
    ...taken,
  ];
  const slot = (i: number) => `${prefix}v${i}`;
  const list = [...arrays.values()];
  let code = original.slice(...loop.body.range!);
  const [bodyStart] = loop.body.range!;
  for (const { range, name } of body.sort((a, b) => b.range[0] - a.range[0]))
    code = code.slice(0, range[0] - bodyStart) + name + code.slice(range[1] - bodyStart);
  const reads = [
    ...list.map(({ name }) => `const ${name} = ${name}_;`),
    ...inputs.map(({ name }, i) => `${i < state.length ? 'let' : 'const'} ${name} = ${slot(i)};`),
  ];
  const source = `return (${list.map(({ name }) => `${name}_`).join(', ')}) => {
${inputs.length ? `let ${inputs.map((_, i) => slot(i)).join(', ')};` : ''}
return {
set(v) { ${inputs.map((_, i) => `${slot(i)} = v[${i}];`).join(' ')} },
run: function ${label(loop, parents)}(${prefix}from, ${prefix}to) {
${reads.join('\n')}
let ${index} = ${prefix}from;
for (; ${index} ${header.step > 0 ? '<' : '>'} ${prefix}to; ${index} += ${header.step}) ${code}
${state.map(({ name }, i) => `${slot(i)} = ${name};`).join(' ')}
return ${index};
},
get() { return [${state.map((_, i) => slot(i)).join(', ')}]; }
};
};`;
  const maker = emit.lift(
    start,
    `${emit.helper('$compiler')}.createArrayLoop(${JSON.stringify(source)}, ${nested}, ${header.step})`,
    loopStart,
    true
  );
  const [from, end] = [text(header.from), text(header.end)];
  const long = Math.abs(header.step) * (nested ? NESTED_LONG : LONG);
  const count = header.step > 0 ? `(${end}) - (${from})` : `(${from}) - (${end})`;
  const result = emit.name();
  const takes = (inputs: Taken[]) => `[${inputs.map(({ from }) => from).join(', ')}]`;
  emit.output.appendLeft(
    loopStart,
    `{ const ${result} = ${count} >= ${long} ? ${maker}(${takes(list)}, ${takes(inputs)}, ${from}, ${end}) : undefined;
if (${result}) { ${state.map(({ name }, i) => `${name} = ${result}[${i}];`).join(' ')} } else `
  );
  emit.output.appendRight(loopEnd, ' }');
  return true;
}

/** Names a compiled loop after the function it is in, for a profile or an error to show. */
function label(loop: Node, parents: WeakMap<Node, Node>) {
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
