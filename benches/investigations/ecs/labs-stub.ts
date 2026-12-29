/** Stands in for Labs, so a scenario file hands over its benches and nothing is run on import. */
import strict from 'node:assert/strict';

type Yielded = { step: () => unknown; snapshot?: () => unknown };
export type Entry = { group: string; name: string; run: () => Generator<Yielded> };

export const entries: Entry[] = [];
let current = '';

export function group(title: string, run: () => void) {
  current = title;
  run();
}

export function bench(name: string, options: unknown, run?: Entry['run']) {
  entries.push({ group: current, name, run: run ?? (options as Entry['run']) });
}

export const assert = {
  equal(actual: unknown, expected: unknown) {
    strict.deepEqual(actual, expected);
  },
};
