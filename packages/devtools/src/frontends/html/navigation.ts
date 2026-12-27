import type { Trait, TraitRecord } from '@koota/core';
import { listActions, navigationActions } from '../../navigation/actions';
import { getBackName, getPicked, getStart } from '../../navigation/screen';
import { getPanel } from '../../panel/panel';
import { getDevtools } from './panel';
import { getIsSplit } from './ui/pane';
import { once } from './ui/refresh';
import { createContext } from './ui/view';

/**
 * Given around the list that pages start from, which is beside them when there is room. It holds
 * what reads the page of each kind that was picked in the list, for all rows together.
 */
export const ListContext = createContext<Map<Trait, () => unknown> | null>(null);

/** Whether it is the list with a page beside it, so it has less room and tells less. */
export function getIsBesidePage(): boolean {
  return ListContext.get() !== null && getIsSplit();
}

/** Where rows lead. */
export function getNavigation() {
  return (ListContext.get() ? listActions : navigationActions)(getDevtools());
}

/** What the page of a kind is about that is open beside the list. */
export function followPicked<T extends Trait>(page: T): () => TraitRecord<T> | undefined {
  const world = getDevtools();
  const list = ListContext.get();
  if (!list) return () => undefined;
  if (!list.has(page)) {
    list.set(
      page,
      once(() => getPicked(world, page))
    );
  }
  return list.get(page) as () => TraitRecord<T> | undefined;
}

/** Where the page came from, unless that is beside it. */
export function followBack() {
  const world = getDevtools();
  const getScreen = ListContext.get() ? getStart : getPanel;
  return {
    name: () => getBackName(world, getScreen(world)),
    goBack: () => navigationActions(world).goBack(getScreen(world)),
  };
}
