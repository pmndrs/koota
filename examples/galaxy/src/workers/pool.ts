import { type GasWork, solveGas } from '../gas/forces';
import { type GravityWork, solveGravity } from '../gravity/forces';
import { refit, type RefitWork } from '../gravity/tree/refit';

type Work = GravityWork | GasWork | RefitWork;
type Helper = { postMessage(message: Assignment): void; terminate(): void };
type Assignment = { work: Work; control: Int32Array };
export type Pool = ReturnType<typeof createPool>;

const CHUNK = 16;
const NEXT = 0;
const PENDING = 1;
const FAILED = 2;

function solve(work: Work, start: number, end: number) {
  if (work.kind === 'gravity') solveGravity(work, start, end);
  else if (work.kind === 'refit') {
    const { batchEnd } = work.nodeData;
    refit(work, start === 0 ? 0 : batchEnd[start - 1], batchEnd[end - 1]);
  } else solveGas(work, start, end);
}

// Dense parts of the galaxy take longer to search. Claim nearby targets together until
// there are none left. The coordinator takes chunks too.
function takeChunks({ work, control }: Assignment) {
  while (true) {
    const start = Atomics.add(control, NEXT, CHUNK);
    if (start >= work.count) return;
    solve(work, start, Math.min(start + CHUNK, work.count));
  }
}

export function help(assignment: Assignment) {
  const { control } = assignment;
  try {
    takeChunks(assignment);
  } catch (error) {
    Atomics.store(control, FAILED, 1);
    throw error;
  } finally {
    if (Atomics.sub(control, PENDING, 1) === 1) Atomics.notify(control, PENDING);
  }
}

/** Only a thread that can block may own the pool. All writes finish before eachTable returns. */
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

export function run(pool: Pool | undefined, work: Work) {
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
    takeChunks(assignment);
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
