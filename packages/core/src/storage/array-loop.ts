import { compileFunction } from '../compile-function';

/** A loop compiled for one set of arrays. It is given its values, run in batches and read. */
type Loop = {
  set(values: readonly unknown[]): void;
  /** Runs the loop until its variable reaches the end, and says where it stopped. */
  run: (this: void, from: number, end: number) => number;
  /** The values of the variables the loop writes, in their order among those it was given. */
  get(): unknown[];
};

/** A set of arrays a loop has run over, and the loop made for it once it has come back. */
type Binding = { arrays: readonly unknown[]; runs: number; loop: Loop | undefined };

/** The iterations of a batch. A nested loop does more in each. */
const BATCH = 4096;
const NESTED_BATCH = 64;

/**
 * Runs a loop over typed arrays as code of its own for each set of them. V8 compiles a function
 * for the very arrays it closes over, with their type, length and place in memory known, as long
 * as it is the only one made from its source. A loop that looks elements up at positions it reads
 * from another array gains the most, since each of those reads is checked on its own.
 *
 * The answer is undefined when the loop has to run as it was written: for arrays that have not
 * come back yet, since code for them would not pay, and for a value whose use could run other
 * code. Nothing has run then. Bindings are kept by the first array and do not keep it alive.
 */
export function createArrayLoop(source: string, nested: boolean, step: number) {
  const bindings = new WeakMap<object, Binding[]>();
  let last: WeakRef<Binding> | undefined;
  let made = 0;
  const batch = step * (nested ? NESTED_BATCH : BATCH);

  function bind(arrays: readonly unknown[]) {
    const recent = last?.deref();
    if (recent !== undefined && isSame(recent.arrays, arrays)) return recent;
    const [first] = arrays;
    if (!isNumeric(first)) return;
    let known = bindings.get(first);
    if (known === undefined) bindings.set(first, (known = []));
    let binding = known.find((candidate) => isSame(candidate.arrays, arrays));
    if (binding === undefined) {
      if (!arrays.every(isNumeric)) return;
      binding = { arrays, runs: 0, loop: undefined };
      // An array that lasts can meet others that do not, such as one made on every frame.
      if (known.push(binding) > 8) known.shift();
    }
    last = new WeakRef(binding);
    return binding;
  }

  return (arrays: readonly unknown[], values: readonly unknown[], from: number, end: number) => {
    if (typeof from !== 'number' || typeof end !== 'number') return;
    for (const value of values) {
      if (typeof value !== 'number' && typeof value !== 'boolean') return;
    }
    const binding = bind(arrays);
    if (binding === undefined || (binding.loop === undefined && ++binding.runs < 3)) return;
    // V8 shares what it compiled between equal sources, so each is told apart by its number.
    const loop = (binding.loop ??= compileFunction(`${source}\n// ${made++}`)()(...arrays) as Loop);
    loop.set(values);
    if (step > 0) {
      while (from < end) from = runBatch(loop.run, from, Math.min(end, from + batch));
    } else {
      while (from > end) from = runBatch(loop.run, from, Math.max(end, from + batch));
    }
    return loop.get();
  };
}

/** The one place that runs loops. It has seen several, so V8 keeps each a function of its own. */
function runBatch(run: Loop['run'], from: number, end: number) {
  return run(from, end);
}

function isSame(a: readonly unknown[], b: readonly unknown[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether every element is a number, so that using one never runs code of the app. */
function isNumeric(value: unknown): value is object {
  return (
    ArrayBuffer.isView(value) &&
    /^\[object (?:Int|Uint|Float)\w*Array\]$/.test(Object.prototype.toString.call(value))
  );
}
