import { getQueryName, type Query } from '../../../queries/queries';
import { followQueries } from '../app-data';
import { getAppWorld } from '../app-world';
import { createKeptState } from '../ui/kept-state';
import { PageBody, PageHeader } from '../ui/page';
import { derive } from '../ui/refresh';
import { TextInput } from '../ui/text-input';
import type { Child } from '../ui/view';
import { VirtualList } from '../ui/virtual-list';
import { QueryRow } from './query-row';

export function QueryList(queries: () => Query[]): Child {
  return VirtualList(
    { items: queries, keyOf: (query) => query, emptyMessage: 'No queries' },
    (query) => QueryRow({ query })
  );
}

/** Every query the app has run, in the order it first ran them. */
export function WorldQueryList(): Child {
  const world = getAppWorld();
  const queries = followQueries(world);
  const text = createKeptState('search', '');
  const getMatches = derive(
    () => [queries(), text().toLowerCase()],
    (queries, text) =>
      queries.filter((query) => getQueryName(world, query).toLowerCase().includes(text))
  );

  return [
    PageHeader({}, TextInput({ text, placeholder: 'Search by trait' })),
    PageBody({}, () => QueryList(getMatches)),
  ];
}
