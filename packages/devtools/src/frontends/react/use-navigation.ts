import type { Trait } from '@koota/core';
import { useActions, useWorld } from '@koota/react';
import { createContext, useContext } from 'react';
import { listActions, navigationActions } from '../../navigation/actions';
import { getBackName, getPicked, getStart } from '../../navigation/screen';
import { getPanel } from '../../panel/panel';
import { useIsSplit } from './ui/pane';
import { useLive } from './use-app-data';

/** Whether something is on the list that pages start from, which is beside them when there is room. */
export const InList = createContext(false);

/** Whether it is the list with a page beside it, so it has less room and tells less. */
export function useIsBesidePage(): boolean {
  const isSplit = useIsSplit();
  return useContext(InList) && isSplit;
}

/** Where rows lead. */
export function useNavigation() {
  return useActions(useContext(InList) ? listActions : navigationActions);
}

/** What the page of a kind is about that is open beside the list. */
export function usePicked<T extends Trait>(page: T) {
  const world = useWorld();
  return useContext(InList) ? getPicked(world, page) : undefined;
}

/** Where the page came from, unless that is beside it. */
export function useBack() {
  const world = useWorld();
  const { goBack } = useActions(navigationActions);
  const screen = useContext(InList) ? getStart(world) : getPanel(world);
  const name = useLive(() => getBackName(world, screen));
  return { name, goBack: () => goBack(screen) };
}
