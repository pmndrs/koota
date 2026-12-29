import { Option } from './option';
import type { State } from './refresh';
import type { Child, Live } from './view';

/** What a filter narrows a page to. With nothing picked the page shows everything. */
export type Picks<T> = State<ReadonlySet<T>>;

export function isLeftOut<T>(picks: Picks<T>, value: T): boolean {
  return picks().size > 0 && !picks().has(value);
}

interface PickOptionProps<T> {
  picks: Picks<T>;
  value: T;
  icon?: Child;
  count?: Live<number>;
}

/** One of the values of a filter, of which any number can be picked. */
export function PickOption<T>(name: Child, props: PickOptionProps<T>): HTMLElement {
  const { picks, value, ...others } = props;
  return Option(name, {
    ...others,
    picked: () => picks().has(value),
    quiet: () => isLeftOut(picks, value),
    onclick: () => {
      const next = new Set(picks());
      if (!next.delete(value)) next.add(value);
      picks.set(next);
    },
  });
}
