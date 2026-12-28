import { compileFunction } from '../compile-function';

/** A loop as the compiler took it out of its function. Every name is one the body uses. */
type Source = {
  /** What its code is called in a profile. */
  name: string;
  body: string;
  index: string;
  step: number;
  /** Whether another loop is inside it. */
  nested: boolean;
  arrays: string[];
  /** Names of the module that keep their value, which is made part of the code. */
  constants: string[];
  /** Numbers that can differ on every run. The first ones are those the loop writes. */
  values: string[];
  writes: number;
};

/** A loop compiled for one set of arrays. It is given its values, run in batches and read. */
type Loop = {
  set(values: readonly unknown[]): void;
  /** Runs the loop until its variable reaches the end, and says where it stopped. */
  run: (this: void, from: number, end: number) => number;
  /** The values of the variables the loop writes. */
  get(): unknown[];
};

/**
 * Arrays and constants that a loop has run over, with the loops made for them once they have come
 * back. There is one for each combination of values that are whole numbers.
 */
type Binding = { bound: readonly unknown[]; runs: number; loops: Map<number, Loop> };

/**
 * Runs a loop over typed arrays as code of its own for each set of them. V8 compiles a function
 * for the very values it closes over, with the type, length and place in memory of an array known,
 * as long as it is the only one made from its source. A loop that looks elements up at positions it
 * reads from another array gains the most, since each of those reads is checked on its own.
 *
 * Code is also made for which values are whole numbers of 32 bits. V8 cannot tell that of a value
 * it is handed, and would check it again wherever the loop uses it.
 *
 * The answer is undefined when the loop has to run as it was written: for arrays that have not
 * come back yet, since code for them would not pay, and for a value whose use could run other
 * code. Nothing has run then. Bindings are kept by the first array and do not keep it alive.
 */
export function createArrayLoop(source: Source) {
  const { step, nested, writes } = source;
  const bindings = new WeakMap<object, Binding[]>();
  let last: WeakRef<Binding> | undefined;
  // A nested loop does more in each of its iterations.
  const batch = step * (nested ? 256 : 4096);

  function bind(arrays: readonly unknown[], constants: readonly unknown[]) {
    const recent = last?.deref();
    if (recent !== undefined && isSame(recent.bound, arrays, constants)) return recent;
    const [first] = arrays;
    if (!isNumeric(first)) return;
    let known = bindings.get(first);
    if (known === undefined) bindings.set(first, (known = []));
    let binding = known.find(({ bound }) => isSame(bound, arrays, constants));
    if (binding === undefined) {
      if (!arrays.every(isNumeric) || !constants.every(isPlain)) return;
      binding = { bound: [...arrays, ...constants], runs: 0, loops: new Map() };
      // An array that lasts can meet others that do not, such as one made on every frame.
      if (known.push(binding) > 8) known.shift();
    }
    last = new WeakRef(binding);
    return binding;
  }

  function prepare({ bound, loops }: Binding, values: readonly unknown[], whole: number) {
    let loop = loops.get(whole);
    if (loop === undefined) loops.set(whole, (loop = makeLoop(source, bound, whole)));
    loop.set(values);
    return loop;
  }

  return (
    arrays: readonly unknown[],
    constants: readonly unknown[],
    values: readonly unknown[],
    from: number,
    end: number
  ) => {
    if (typeof from !== 'number' || typeof end !== 'number' || !values.every(isPlain)) return;
    const binding = bind(arrays, constants);
    if (binding === undefined || (binding.loops.size === 0 && ++binding.runs < 3)) return;
    let whole = findWhole(values, from, end);
    let loop = prepare(binding, values, whole);
    while (true) {
      const to = step > 0 ? Math.min(end, from + batch) : Math.max(end, from + batch);
      from = runBatch(loop.run, from, to);
      if (!(step > 0 ? from < end : from > end)) return loop.get();
      if (writes === 0 && isWhole(from)) continue;
      // A total that started whole can have become a fraction, which other code goes on with.
      const next = [...loop.get(), ...values.slice(writes)];
      const now = findWhole(next, from, end);
      if (now !== whole) loop = prepare(binding, next, (whole = now));
    }
  };
}

let made = 0;

/** Writes the code of a loop for what it is bound to and for the values that are whole. */
function makeLoop(source: Source, bound: readonly unknown[], whole: number): Loop {
  const { name, body, index, step, arrays, constants, values, writes } = source;
  // The compiler made this name, so that nothing in the loop starts with it.
  const [own] = arrays;
  const slots = values.map((_, i) => `${own}v${i}`);
  const names = [...arrays, ...constants];
  const hint = (i: number) => (i < 31 && whole & (1 << i) ? ' | 0' : '');
  // V8 shares what it compiled between equal sources, so each is told apart by its number.
  return compileFunction(
    ...names.map((_, i) => `${own}b${i}`),
    `var ${[`${own}n`, ...slots].join(', ')};
return {
set(v) { ${slots.map((slot, i) => `${slot} = v[${i}];`).join(' ')} },
run: function ${name}(${own}from, ${own}end) {
${names.map((name, i) => `const ${name} = ${own}b${i};`).join('\n')}
${values.map((name, i) => `${i < writes ? 'let' : 'const'} ${name} = ${slots[i]}${hint(i + 1)};`).join('\n')}
const ${own}to = ${own}end${hint(0)};
let ${index} = ${own}from${hint(0)};
for (; ${index} ${step > 0 ? '<' : '>'} ${own}to; ${index} += ${step}) ${body}
${slots
  .slice(0, writes)
  .map((slot, i) => `${slot} = ${values[i]};`)
  .join(' ')}
return ${index};
},
get() { return [${slots.slice(0, writes).join(', ')}]; }
};
// ${made++}`
  )(...bound) as Loop;
}

/** Whether a loop has enough ahead of it. Anything but numbers is left to the loop as written. */
export function isLong(from: unknown, end: unknown, length: number) {
  return typeof from === 'number' && typeof end === 'number' && end - from >= length;
}

/**
 * Whether a field reached through others holds a value. A getter could give another one after a
 * loop wrote an element, so a loop that reads one runs as written. The length of a typed array is
 * a getter that never does.
 */
export function holdsValue(object: any, ...keys: string[]) {
  for (const key of keys) {
    if (object === null || typeof object !== 'object') return false;
    if (key === 'length' && ArrayBuffer.isView(object)) return true;
    const field = Object.getOwnPropertyDescriptor(object, key);
    if (field === undefined || field.get !== undefined || field.set !== undefined) return false;
    object = field.value;
  }
  return true;
}

/** A bit for the bounds and for each of the first 30 values, set for those that are whole. */
function findWhole(values: readonly unknown[], from: number, end: number) {
  let whole = isWhole(from) && isWhole(end) ? 1 : 0;
  for (let i = 0; i < values.length && i < 30; i++) if (isWhole(values[i])) whole |= 2 << i;
  return whole;
}

/** Whether a value is what `| 0` makes of it. Zero with a minus sign is not. */
function isWhole(value: unknown) {
  return Object.is(value, (value as number) | 0);
}

/** The one place that runs loops. It has seen several, so V8 keeps each a function of its own. */
function runBatch(run: Loop['run'], from: number, end: number) {
  return run(from, end);
}

function isSame(
  bound: readonly unknown[],
  arrays: readonly unknown[],
  constants: readonly unknown[]
) {
  const { length } = arrays;
  for (let i = 0; i < length; i++) if (bound[i] !== arrays[i]) return false;
  for (let i = 0; i < constants.length; i++)
    if (!Object.is(bound[length + i], constants[i])) return false;
  return true;
}

function isPlain(value: unknown) {
  return typeof value === 'number' || typeof value === 'boolean';
}

/** Whether every element is a number, so that using one never runs code of the app. */
function isNumeric(value: unknown): value is object {
  return (
    ArrayBuffer.isView(value) &&
    /^\[object (?:Int|Uint|Float)\w*Array\]$/.test(Object.prototype.toString.call(value))
  );
}
