import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { createPool } from '../workers/pool';

export function createNodePool(count = Math.min(7, availableParallelism() - 1)) {
  return createPool(
    Array.from({ length: count }, () => new Worker(new URL('./node-worker.ts', import.meta.url)))
  );
}
