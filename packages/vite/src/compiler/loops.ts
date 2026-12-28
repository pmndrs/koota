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

/** A name or field from outside the loop, with the name the compiled loop has for it. */
type Taken = { name: string; from: string };

/**
 * Runs a loop as code of its own for the typed arrays it works on, where the loop only computes:
 * it reads and writes elements of arrays and numbers of its own, and calls nothing but Math. No
 * other code can run in between, so the arrays, the fields they are read from and the variables of
 * the function around it stay what they are until it ends. That makes the two the same.
 *
 * Whether the arrays are typed, the rest are numbers and a field is not a getter is known when it
 * runs, so the loop stays where it is for every other case. It also stays as it is when it is short, and when it takes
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
  // A kernel is a copy of its callback that reads columns in place of these nodes. What is put
  // before a loop would still name the record they belong to.
  const isInKernel = c.kernels.some(({ edits }) =>
    edits.some(({ node }) => node.start < loopEnd && node.end > loopStart)
  );
  if (isInKernel) return false;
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
  /** Each field that is read, as the arguments of the check that it only holds a value. */
  const reads = new Set<string>();
  let nested = false;
  let writesElements = false;

  /** A name or a field of one from outside the loop. It reads undefined where one is missing. */
  function path(node: Node, keys = ''): string | undefined {
    if (node.type === 'Identifier') {
      const variable = variables.get(node);
      if (!variable || isInside(variable) || totals.has(variable)) return;
      owners.add(variable);
      if (keys) reads.add(node.name + keys);
      return node.name;
    }
    if (node.type !== 'MemberExpression' || node.computed || node.optional) return;
    const key = text(node.property as Node);
    const object = path(node.object as Node, `, '${key}'${keys}`);
    return object && `${object}?.${key}`;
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
    if (target.type === 'MemberExpression') return (writesElements ||= target.computed);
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
        // The text of a sequence would be more than one argument.
        if (/^(Assignment|Update|Sequence)Expression$/.test(node.type)) isStable = false;
        // An element can be one the loop writes, through any array that shares its memory.
        if (part === header.end && writesElements && node.type === 'MemberExpression')
          isStable &&= !node.computed;
        const variable = part === header.end && node.type === 'Identifier' && variables.get(node);
        if (variable && (written.has(variable) || isInside(variable))) isStable = false;
      },
    });
  }
  if (!isStable || !arrays.size || [...owners].some((owner) => written.has(owner))) return false;

  const state = [...written].filter((variable) => !isInside(variable));
  if (!looksUp(indices, given, state, variables)) return false;

  const index = header.id.name;
  // A name of the module that is never assigned keeps its value, so that is made part of the code.
  const isConstant = ({ defs: [def] }: Variable) =>
    def?.type === 'ImportBinding' ||
    (def?.type === 'Variable' &&
      def.parent.kind === 'const' &&
      variables.get(def.name)?.scope.type === 'module');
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
  const source = {
    name: label(loop, parents),
    body: code,
    index,
    step: header.step,
    nested,
    arrays: names(list),
    constants: names(constants),
    values: names(inputs),
    writes: state.length,
  };
  const compiler = emit.helper('$compiler');
  const maker = emit.lift(
    start,
    `${compiler}.createArrayLoop(${JSON.stringify(source)})`,
    loopStart,
    true
  );
  const [from, end] = [text(header.from), text(header.end)];
  // Starting a loop that is shorter than this takes longer than it saves.
  const long = Math.abs(header.step) * (nested ? 64 : 512);
  const range = header.step > 0 ? `${from}, ${end}` : `${end}, ${from}`;
  const conditions = [
    `${compiler}.isLong(${range}, ${long})`,
    ...[...reads].map((read) => `${compiler}.holdsValue(${read})`),
  ];
  const result = emit.name();
  const takes = (inputs: Taken[]) => `[${inputs.map(({ from }) => from).join(', ')}]`;
  emit.output.appendLeft(
    loopStart,
    `{ const ${result} = ${conditions.join(' && ')} ? ${maker}(${takes(list)}, ${takes(constants)}, ${takes(inputs)}, ${from}, ${end}) : undefined;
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
