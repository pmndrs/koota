import { systemWalks } from '../view/replace';
import { bindSystem } from './system';
import type { System } from './types';

/** Keep the original system scope and its views across edits. */
export function replaceableSystem(run: System<any[], unknown>) {
  const work = { walks: systemWalks(), run };
  return {
    value: bindSystem(work),
    prepare(next: System<any[], unknown>, label: string) {
      if (typeof next !== 'function') throw new TypeError(`${label} needs a function.`);
      return () => {
        work.run = next;
        work.walks.clear();
      };
    },
  };
}
