import { system } from './system';
import type { System } from './types';

/** Keep the original system scope and its compiled views across edits. */
export function replaceableSystem(run: System<any[], unknown>) {
  return {
    value: system((world, ...args: unknown[]) => run(world, ...args)),
    prepare(next: System<any[], unknown>, label: string) {
      if (typeof next !== 'function') throw new TypeError(`${label} needs a function.`);
      return () => {
        run = next;
      };
    },
  };
}
