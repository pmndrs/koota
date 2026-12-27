import { readFileSync } from 'node:fs';
import { loadCore } from '@koota/wasm/kernel';
import { createEngine } from '@koota/wasm/kernel/control';

export { Index, Not, Or, R, Read, Self, createAdded, createChanged, trait } from '@koota/wasm/kernel';

export const { createWorld } = loadCore(
  process.env.KOOTA_BENCH_KERNEL === 'control'
    ? createEngine
    : readFileSync(new URL('../../packages/wasm/.kernel/kernel.wasm', import.meta.url))
);

/** The kernel keeps no views per system and counts no rounds, so a system is its function. */
export function system<A extends unknown[], R>(run: (...args: A) => R) {
  return run;
}
