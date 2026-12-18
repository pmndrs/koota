/** Work is a number of independent items. A solver handles any run of them on any thread. */
export type Work = { kind: string; count: number };
export type Solve<W extends Work> = (work: W, start: number, end: number) => void;
export type Assignment<W extends Work = Work> = { work: W; control: Int32Array };
type Helper = { postMessage(message: Assignment): void; terminate(): void };
export type Pool = ReturnType<typeof createPool>;

const CHUNK = 16;
const NEXT = 0;
const PENDING = 1;
const FAILED = 2;

// Items differ in cost, so each thread claims a chunk at a time until none are left. The
// coordinator takes chunks too.
function takeChunks<W extends Work>(work: W, control: Int32Array, solve: Solve<W>) {
  while (true) {
    const start = Atomics.add(control, NEXT, CHUNK);
    if (start >= work.count) return;
    solve(work, start, Math.min(start + CHUNK, work.count));
  }
}

/** A helper thread takes chunks of the work it was posted, with the solver for its kind. */
export function help<W extends Work>({ work, control }: Assignment<W>, solve: Solve<W>) {
  try {
    takeChunks(work, control, solve);
  } catch (error) {
    Atomics.store(control, FAILED, 1);
    throw error;
  } finally {
    if (Atomics.sub(control, PENDING, 1) === 1) Atomics.notify(control, PENDING);
  }
}

/** Only a thread that can block may own the pool. A job's writes finish before run returns. */
export function createPool(helpers: Helper[]) {
  const control = new Int32Array(new SharedArrayBuffer(3 * Int32Array.BYTES_PER_ELEMENT));
  return {
    helpers,
    control,
    close() {
      for (const helper of helpers) helper.terminate();
      helpers.length = 0;
    },
  };
}

/** Solve every item of the work, on this thread alone when the pool is missing or the work small. */
export function run<W extends Work>(pool: Pool | undefined, work: W, solve: Solve<W>) {
  // Leave at least two chunks per thread to cover the cost of dispatch.
  const threads = Math.floor(work.count / (2 * CHUNK));
  if (!pool || !pool.helpers.length || threads < 2) {
    solve(work, 0, work.count);
    return;
  }
  const { helpers, control } = pool;
  const count = Math.min(helpers.length, threads - 1);
  const assignment = { work, control };
  Atomics.store(control, NEXT, 0);
  Atomics.store(control, PENDING, count);
  try {
    for (let i = 0; i < count; i++) helpers[i].postMessage(assignment);
    takeChunks(work, control, solve);
    for (let left = Atomics.load(control, PENDING); left > 0; left = Atomics.load(control, PENDING)) {
      if (Atomics.wait(control, PENDING, left, 10000) === 'timed-out') {
        throw new Error('Galaxy worker did not finish');
      }
    }
    if (Atomics.load(control, FAILED)) throw new Error('Galaxy worker failed');
  } catch (error) {
    pool.close();
    throw error;
  }
}
