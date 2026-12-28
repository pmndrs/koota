/** Runs a part of the loop. It answers where it stopped, then the values of what the loop writes. */
type Part = (from: number, end: number, ...values: unknown[]) => unknown[];

/** Runs the whole loop. It answers its values, the ones that the loop writes first. */
type Loop = (from: number, end: number, ...values: unknown[]) => unknown[];

/**
 * A copy of a loop as the compiler wrote it, which is made for the arrays and constants given. It
 * has a bit set for each value that is a whole number whenever the loop runs.
 */
type Copy = (whole: number, ...bound: unknown[]) => Part;

/** What a loop does with its arrays, by how many of each the compiler hands over. */
type Shape = {
  step: number;
  /** Whether another loop is inside it. */
  nested: boolean;
  arrays: number;
  /** Names of the module that keep their value, which is made part of the code. */
  constants: number;
  /** How many of the values the loop writes. They are the first ones. */
  writes: number;
};

/** What is known of a loop over one set of arrays. */
type Binding = {
  /** Its copy, once the arrays came back. */
  loop: Loop | undefined;
  /** The values that the copy takes for whole numbers. */
  taken: number;
  /** The values that have been whole numbers so far. */
  whole: number;
};

/** Bindings by each of their arrays in turn, so that one is let go with any of its arrays. */
type Bindings = WeakMap<object, Bindings | Binding>;

/**
 * Hands out the copies of a loop over typed arrays, each to one set of arrays. V8 compiles a
 * function for the very values it closes over while there is one closure of it, so it knows the
 * type, length and place in memory of each array. In a loop that writes elements it would
 * otherwise look them up again after every write.
 *
 * Arrays get a copy when they come back, so a grid that is made, filled and let go takes none.
 * Sets that come after the last copy run the loop as it was written.
 *
 * The answer is the code to run, or undefined when the loop has to run as it was written.
 */
function createArrayLoop(shape: Shape, copies: Copy[]) {
  const { arrays, constants } = shape;
  const bindings: Bindings = new WeakMap();
  const firstValue = arrays + constants;
  let taken = 0;
  let known: unknown[] | undefined;

  /** The binding of the arrays given, or undefined the first time they are seen together. */
  function find(given: unknown[]) {
    let level = bindings;
    for (let i = 0; i < arrays - 1; i++) {
      let next = level.get(given[i] as object);
      if (next === undefined) {
        if (!isNumeric(given[i])) return;
        level.set(given[i] as object, (next = new WeakMap()));
      }
      level = next as Bindings;
    }
    const last = given[arrays - 1] as object;
    const binding = level.get(last);
    if (binding === undefined && isNumeric(last))
      level.set(last, { loop: undefined, taken: 0, whole: -1 });
    return binding as Binding | undefined;
  }

  return (...given: unknown[]): Loop | undefined => {
    const binding = find(given);
    if (binding === undefined || (binding.loop === undefined && taken === copies.length)) return;
    // Using an object could run code of the app.
    for (let i = firstValue; i < given.length; i++) if (Object(given[i]) === given[i]) return;
    known ??= given.slice(arrays, firstValue);
    // An import can change, so its value is only part of the code while it stays.
    for (let i = 0; i < constants; i++) {
      if (typeof known[i] !== 'number' && typeof known[i] !== 'boolean') return;
      if (!Object.is(known[i], given[arrays + i])) return;
    }
    // A value that turned out to be a fraction takes another copy.
    const whole = (binding.whole &= findWhole(given.slice(firstValue)));
    if (binding.loop === undefined || binding.taken !== whole) {
      if (taken === copies.length) return;
      binding.taken = whole;
      binding.loop = runInParts(shape, copies[taken++], given.slice(0, firstValue), binding);
    }
    return binding.loop;
  };
}

/**
 * Runs a loop in parts. V8 only compiles a function for what it closes over when it is called
 * again, and a long loop can be called once.
 */
function runInParts(shape: Shape, copy: Copy, bound: unknown[], binding: Binding): Loop {
  const { step, nested, writes } = shape;
  const length = step * (nested ? 32 : 4096);
  const whole = binding.taken;
  const exact = copy(whole, ...bound);
  return (from, end, ...values) => {
    let part = exact;
    while (step > 0 ? from < end : from > end) {
      const to = step > 0 ? Math.min(end, from + length) : Math.max(end, from + length);
      const result = part(from, to, ...values);
      for (let i = 0; i < writes; i++) {
        values[i] = result[i + 1];
        if (whole & (1 << i) && !isWhole(values[i])) binding.whole &= ~(1 << i);
      }
      from = result[0] as number;
      // The loop was left early.
      if (step > 0 ? from < to : from > to) break;
      // A total became a fraction. This run ends without hints and the next one takes a new copy.
      if (part === exact && (binding.whole & whole) !== whole) part = copy(0, ...bound);
    }
    return values;
  };
}

/** A bit for each of the first 31 values, set for those that are whole numbers. */
function findWhole(values: unknown[]) {
  let whole = 0;
  for (let i = 0; i < values.length && i < 31; i++) if (isWhole(values[i])) whole |= 1 << i;
  return whole;
}

/** Whether a loop has enough ahead of it, between bounds that are whole numbers of 32 bits. */
function isLong(from: unknown, end: unknown, length: number) {
  return isWhole(from) && isWhole(end) && (end as number) - (from as number) >= length;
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
