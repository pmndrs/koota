import {
  findsNothing,
  getQueryKind,
  getQueryName,
  type Query,
  type QueryKind,
  readQueryCount,
} from '../../../queries/queries';
import { followList, followQueries } from '../app-data';
import { getAppWorld } from '../app-world';
import { createEmptyCheck } from '../ui/empty-check';
import { Filter } from '../ui/filter';
import { ChangeIcon, EntityIcon, HideIcon, WorldIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { Option } from '../ui/option';
import { PageBody, PageHeader } from '../ui/page';
import { isLeftOut, PickOption } from '../ui/pick-option';
import { derive } from '../ui/refresh';
import { RowDivider } from '../ui/row';
import { TextInput } from '../ui/text-input';
import { type Child, when } from '../ui/view';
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
  const isEmpty = createEmptyCheck<Query>();
  const empty = followList(() =>
    queries().filter((query) => isEmpty(query, findsNothing(query, readQueryCount(world, query))))
  );

  const text = createKeptState('search', '');
  const kinds = createKeptState<ReadonlySet<QueryKind>>('kinds', new Set());
  const hidesEmpty = createKeptState('hides empty', false);

  const getMatches = derive(
    () => [queries(), kinds(), text().toLowerCase(), hidesEmpty() && empty()],
    (queries, _kinds, text, hidden) =>
      queries.filter((query) => {
        if (isLeftOut(kinds, getQueryKind(query)) || (hidden && hidden.includes(query))) return false;
        return getQueryName(world, query).toLowerCase().includes(text);
      })
  );

  const KindOption = (kind: QueryKind, icon: Child) => {
    const getCount = () => queries().filter((query) => getQueryKind(query) === kind).length;
    return when(
      () => getCount() > 0 || kinds().has(kind),
      () => PickOption(kind, { picks: kinds, value: kind, icon, count: getCount })
    );
  };

  return [
    PageHeader(
      {},
      TextInput({ text, placeholder: 'Search by trait' }),
      Filter(
        {
          tooltip: 'Filter queries',
          label: 'Type',
          active: () => kinds().size > 0 || hidesEmpty(),
          onClear: () => {
            kinds.set(new Set());
            hidesEmpty.set(false);
          },
        },
        () => [
          KindOption('entities', EntityIcon()),
          KindOption('changes', ChangeIcon()),
          KindOption('world', WorldIcon()),
          RowDivider(),
          Option('hide empty', {
            icon: HideIcon(),
            count: () => empty().length,
            picked: hidesEmpty,
            onclick: () => hidesEmpty.set(!hidesEmpty()),
          }),
        ]
      )
    ),
    PageBody({}, () => QueryList(getMatches)),
  ];
}
