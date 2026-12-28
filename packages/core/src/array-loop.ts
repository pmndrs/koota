import { compileFunction } from './compile-function';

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
  /** Everything else from outside. The first ones are those the loop writes. */
  values: string[];
  writes: number;
};

/** Runs a part of the loop. It answers where it stopped, then the values of what the loop writes. */
type Part = (from: number, end: number, ...values: unknown[]) => unknown[];

/** Runs the whole loop. It answers its values, the ones that the loop writes first. */
type Loop = (from: number, end: number, ...values: unknown[]) => unknown[];

/** What is known of a loop over one set of arrays. */
type Binding = {
  /** How many iterations the loop has done. */
  work: number;
  loop: Loop | undefined;
};

/** Bindings by each of their arrays in turn, so that one is let go with any of its arrays. */
type Bindings = WeakMap<object, Bindings | Binding | null>;

/**
 * Makes code for a loop over typed arrays that is bound to the arrays. V8 compiles a function for
 * the very values it closes over, so it knows the type, length and place in memory of each array.
 * In a loop that writes elements it would otherwise look them up again after every write.
 *
 * Making code takes about a millisecond, and arrays can be let go right after, as when each level
 * has a grid of its own. So the loop runs as written until it has done over ten times that work
 * with the same arrays. What is lost then is small next to what the loop took anyway.
 *
 * The answer is the code to run, or undefined when the loop has to run as it was written.
 */
function createArrayLoop(source: Source) {
  const { arrays, constants, step, nested } = source;
  const bindings: Bindings = new WeakMap();
  const lastArray = arrays.length - 1;
  const firstValue = arrays.length + constants.length;
  let known: unknown[] | undefined;

  /** The binding of the arrays given. Each level opens once the arrays before it came back. */
  function find(given: unknown[]) {
    let level = bindings;
    for (let i = 0; ; i++) {
      const array = given[i] as object;
      const next = level.get(array);
      if (i === lastArray && next) return next as Binding;
      if (next) level = next as Bindings;
      else if (next === null) return void level.set(array, new WeakMap());
      else if (!ArrayBuffer.isView(array)) return;
      else if (i < lastArray) return void level.set(array, null);
      else {
        const binding = { work: 0, loop: undefined };
        level.set(array, binding);
        return binding;
      }
    }
  }

  return (from: number, end: number, ...given: unknown[]): Loop | undefined => {
    const binding = find(given);
    if (binding === undefined) return;
    if (binding.work < 2 ** 24) {
      // A nested loop does more in each of its iterations.
      binding.work += ((end - from) / step) * (nested ? 4 : 1);
      return;
    }
    // Using an object could run code of the app.
    for (let i = firstValue; i < given.length; i++) if (Object(given[i]) === given[i]) return;
    known ??= given.slice(lastArray + 1, firstValue);
    // An import can change, so its value is only part of the code while it stays.
    for (let i = 0; i < known.length; i++) {
      if (typeof known[i] !== 'number' && typeof known[i] !== 'boolean') return;
      if (!Object.is(known[i], given[lastArray + 1 + i])) return;
    }
    if (binding.loop === undefined) {
      if (!given.slice(0, lastArray + 1).every(isNumeric)) return;
      binding.loop = bindLoop(source, given.slice(0, firstValue));
    }
    return binding.loop;
  };
}

/**
 * Makes a loop over the arrays and constants given. It runs in parts, since V8 only compiles a
 * function for what it closes over when it is called again, and a long loop can be called once.
 */
function bindLoop(source: Source, bound: unknown[]): Loop {
  const { step, nested, writes } = source;
  const length = step * (nested ? 256 : 4096);
  /** The values that the first code takes for whole numbers. */
  let expected = 0;
  let exact: Part | undefined;
  let general: Part | undefined;
  return (from, end, ...values) => {
    while (step > 0 ? from < end : from > end) {
      const to = step > 0 ? Math.min(end, from + length) : Math.max(end, from + length);
      // A total that started whole can have become a fraction.
      const whole = findWhole(from, end, values);
      if (exact === undefined) exact = makePart(source, bound, (expected = whole));
      const isExact = (whole & expected) === expected;
      const part = isExact ? exact : (general ??= makePart(source, bound, 0));
      const result = part(from, to, ...values);
      from = result[0] as number;
      for (let i = 0; i < writes; i++) values[i] = result[i + 1];
    }
    return values;
  };
}

let made = 0;

/** Writes the code of a loop for its arrays and constants and for the values that are whole. */
function makePart(source: Source, bound: unknown[], whole: number): Part {
  const { name, body, index, step, arrays, constants, values, writes } = source;
  // The compiler made this name, so that nothing in the loop starts with it.
  const [own] = arrays;
  const names = [...arrays, ...constants];
  const reads = names.map((name, i) => `const ${name} = ${own}b${i};`);
  const hints = values.filter((_, i) => i < 30 && whole & (2 << i)).map((v) => `${v} = ${v} | 0;`);
  const hint = whole & 1 ? ' | 0' : '';
  // V8 shares what it compiled between equal sources, so each is told apart by its number.
  return compileFunction(
    ...names.map((_, i) => `${own}b${i}`),
    `return function ${name}(${[`${own}from`, `${own}end`, ...values].join(', ')}) {
${[...reads, ...hints].join('\n')}
const ${own}to = ${own}end${hint};
let ${index} = ${own}from${hint};
for (; ${index} ${step > 0 ? '<' : '>'} ${own}to; ${index} += ${step}) ${body}
return [${[index, ...values.slice(0, writes)].join(', ')}];
};
// ${made++}`
  )(...bound) as Part;
}

/** A bit for the bounds and for each of the first 30 values, set for those that are whole. */
function findWhole(from: number, end: number, values: unknown[]) {
  let whole = isWhole(from) && isWhole(end) ? 1 : 0;
  for (let i = 0; i < values.length && i < 30; i++) if (isWhole(values[i])) whole |= 2 << i;
  return whole;
}

/**
 * Whether a loop has enough ahead of it. A part has to end further on than it starts, which only
 * whole numbers that a number holds exactly are sure to do. Others are left to the loop as written.
 */
function isLong(from: unknown, end: unknown, length: number) {
  return (
    Number.isSafeInteger(from) &&
    Number.isSafeInteger(end) &&
    (end as number) - (from as number) >= length
  );
}

/**
 * Whether fields of an object hold values. A getter could give another one after the loop wrote
 * an element, so a loop that reads one runs as written. The length of a typed array never changes.
 */
function holdsValues(object: unknown, ...keys: string[]) {
  if (object === null || typeof object !== 'object') return false;
  for (const key of keys) {
    if (key === 'length' && ArrayBuffer.isView(object)) continue;
    const field = Object.getOwnPropertyDescriptor(object, key);
    if (field === undefined || field.get !== undefined || field.set !== undefined) return false;
  }
  return true;
}

/** Whether a value is what `| 0` makes of it. Zero with a minus sign is not. */
function isWhole(value: unknown) {
  return Object.is(value, (value as number) | 0);
}

/** Whether every element is a number, so that using one never runs code of the app. */
function isNumeric(value: unknown) {
  return (
    ArrayBuffer.isView(value) &&
    /^\[object (?:Int|Uint|Float)\w*Array\]$/.test(Object.prototype.toString.call(value))
  );
}

/** What compiled loops call. It is apart from $compiler, so that a bundle can hold it alone. */
export const $loops = { createArrayLoop, holdsValues, isLong };
